import path from "node:path"
import * as grpc from "@grpc/grpc-js"
import * as protoLoader from "@grpc/proto-loader"

// Dirección del servidor gRPC de Inventario
const INVENTARIO_GRPC = process.env.INVENTARIO_GRPC ?? "localhost:50051";

const definicion = protoLoader.loadSync(path.join(__dirname, "../proto/inventario.proto"), {
    keepCase: true,
    defaults: true,
});

const paquete = grpc.loadPackageDefinition(definicion) as any;

const cliente = new paquete.inventario.Inventario(
    INVENTARIO_GRPC,
    grpc.credentials.createInsecure()
);

export interface RespuestaReserva{
    sku: string;
    reservado: number;
    restante: number;
}

export function reservar(sku: string, cantidad: number, timeoutMs: number): Promise<RespuestaReserva> {
    return new Promise((resolve, reject) => {
        cliente.reservar(
            { sku, cantidad },
            { deadline: Date.now() + timeoutMs },
            (error: grpc.ServiceError | null, respuesta: RespuestaReserva) => {
                if (error){
                    reject(error);
                    return;
                }
                resolve(respuesta);
            }
        );
    });
}
