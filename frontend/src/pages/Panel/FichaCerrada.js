import React from "react";
import { Card } from "primereact/card";

// Pantalla que reemplaza a la ficha abierta desde ndial cuando el navegador no permite cerrar la pestaña
export const FichaCerrada = () => {
    return (
        <div className="p-d-flex p-jc-center p-mt-6">
            <Card style={{ maxWidth: "480px", textAlign: "center" }}>
                <i className="pi pi-check-circle" style={{ fontSize: "3rem", color: "#22c55e" }}></i>
                <h3>Gestión registrada</h3>
                <p>El agente fue liberado en ndial. Puede cerrar esta ventana.</p>
            </Card>
        </div>
    );
};
