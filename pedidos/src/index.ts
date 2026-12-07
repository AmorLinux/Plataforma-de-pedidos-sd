import express, {Request, Response} from "express";
import {randomUUID} from "node:crypto";
import {contarPrimos} from "./calculo";
import {Worker} from "node:worker_threads";
import path from "node:path"
import { aHttp, llamarConReintentos } from "./inventario-grpc";

const PORT= Number(process.env.PORT?? 3000);
const INVENTARIO_URL= process.env.INVENTARIO_URL ?? "http://localhost:3001";
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 2000);
const REPORTE_N =Number(process.env.REPORTE_N?? 8_000_000)

interface Pedido {
    id: string;
    sku: string;
    cantidad: number;
    creadoEn: string;
}

const pedidos: Pedido []=[];

// Pedidos ya creados por clave de idempotencia y claves que se están procesando.
const pedidosPorClave = new Map<string, Pedido>();
const enProceso = new Set<string>();

const app= express();
app.use(express.json());

app.get ("/health",(_req: Request, res: Response) =>{

    res.json({status:"ok",servicio: "pedidos"});
});

app.get("/pedidos",(_req: Request, res: Response) =>{

    res.json(pedidos);

});

app.post("/pedidos",async(req: Request, res: Response )=>{
const {sku, cantidad}= req.body??{};
if (typeof sku !== "string" || typeof cantidad !== "number" || cantidad <=0){
     res.status(400).json ({error: " tipos de datos incorrectos o cantidad negativa"});
     return;

}
const inicio = performance.now();

// La clave viene del cliente; si no llega o viene vacía, generamos una nueva.
const claveHeader = req.header("Idempotency-Key")?.trim();
const clave = claveHeader && claveHeader.length > 0 ? claveHeader : randomUUID();

// Misma clave con los mismos datos: se devuelve el pedido guardado sin llamar a Inventario.
const previo = pedidosPorClave.get(clave);
if (previo) {
  if (previo.sku !== sku || previo.cantidad !== cantidad) {
    console.warn("[pedidos] clave " + clave + " reutilizada con otros datos");
    res.status(422).json({ error: "IDEMPOTENCY_KEY_REUTILIZADA", motivo: "la clave ya se usó con otro sku u otra cantidad" });
    return;
  }
  res.setHeader("Idempotent-Replayed", "true");
  res.status(201).json(previo);
  return;
}

// Doble clic: la clave ya se está procesando y todavía no hay pedido guardado.
if (enProceso.has(clave)) {
  res.status(409).json({ error: "PEDIDO_EN_PROCESO", clave });
  return;
}

enProceso.add(clave);
try {
  await llamarConReintentos("Reservar", { sku, cantidad, clave });
  const pedido: Pedido = { id: randomUUID(), sku, cantidad, creadoEn: new Date().toISOString() };
  pedidos.push(pedido);
  pedidosPorClave.set(clave, pedido);
  res.status(201).json(pedido);
} catch (error) {
  const duracionMs = Math.round(performance.now() - inicio);
  const { status, cuerpo } = aHttp(error);
  console.error("[pedidos] " + cuerpo.error + ": " + cuerpo.motivo);
  res.status(status).json({ ...cuerpo, duracionMs });
} finally {
  enProceso.delete(clave);
}
});

    function leerN(req: Request):number{
        const n = Number(req.query.n ?? REPORTE_N);
        return Number.isInteger(n) && n>0 && n<=50_000_000 ? n : REPORTE_N;
    };

app.get("/reporte/bloqueante",(req: Request, res: Response )=>{
    const n= leerN(req);
    const inicio= performance.now();
    const primos= contarPrimos(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"bloqueando",n, primos, duracionMs});
});

function contarPrimosenWorker(n:number): Promise<number>{

    return new Promise (( resolve,reject)=>{
            const archivo = path.join (__dirname, "worker-reporte.js");
            const w= new Worker(archivo, {workerData:{n}});
        w.once("message",(primos: number) => resolve(primos) );
        w.once("error",reject);

        });

};

app.get("/reporte/worker", async (req: Request, res: Response )=>{
 const n= leerN(req);
    const inicio= performance.now();
    const primos= await contarPrimosenWorker(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"worker",n, primos, duracionMs});

});

app.listen(PORT,()=>{

console.log("servivio de pedidos escuchando en el puerto: "+PORT+ " inventario: "+INVENTARIO_URL+ " timeout: "+TIMEOUT_MS+"ms");

});

