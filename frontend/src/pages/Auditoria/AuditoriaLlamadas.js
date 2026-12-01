// Auditoría: llamadas con grabación en VICIdial que no tienen gestión en el CyC Web.
import React, { useRef, useState } from "react";
import axios from "axios";
import moment from "moment";
import { Card } from "primereact/card";
import { Calendar } from "primereact/calendar";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Dialog } from "primereact/dialog";
import { Toast } from "primereact/toast";
import { LocalStorageService } from "../../service/LocalStorageService";

const API = process.env.REACT_APP_ROUTE_API;

const SITUACION = {
    SIN_GESTION: { texto: "Sin gestión", color: "#c62828" },
    GESTION_OTRO_CLIENTE: { texto: "Gestión de otro cliente", color: "#ef6c00" },
};

export const AuditoriaLlamadas = () => {
    const toast = useRef(null);
    const dt = useRef(null);
    const [fecha, setFecha] = useState(new Date());
    const [usuario, setUsuario] = useState("");
    const [campana, setCampana] = useState("");
    const [minSeg, setMinSeg] = useState(0);
    const [cargando, setCargando] = useState(false);
    const [data, setData] = useState(null);
    const [audio, setAudio] = useState(null);

    const token = new LocalStorageService().getAccessToken();

    const buscar = () => {
        if (!fecha) return;
        setCargando(true);
        axios
            .get(`${API}gestion/auditoria/llamadas-sin-gestion`, {
                params: { fecha: moment(fecha).format("YYYY-MM-DD"), usuario: usuario || undefined, campana: campana || undefined, min_seg: minSeg || 0 },
                headers: { api_token: token },
            })
            .then((r) => {
                setData(r.data);
                if (r.data.limite_alcanzado) {
                    toast.current.show({ severity: "warn", summary: "Auditoría", detail: "Hay demasiadas llamadas ese día: filtra por usuario o campaña para ver todo." });
                }
            })
            .catch((e) => {
                const msg = e.response && e.response.status === 401 ? "Tu sesión venció. Vuelve a ingresar." : "No se pudo consultar en este momento. Intenta de nuevo.";
                toast.current.show({ severity: "error", summary: "Auditoría", detail: msg });
            })
            .finally(() => setCargando(false));
    };

    const urlAudio = (row, descargar) => `${API}gestion/auditoria/grabacion/${row.recording_id}/mp3?token=${encodeURIComponent(token || "")}${descargar ? "&descargar=1" : ""}`;

    const situacionTemplate = (row) => {
        const s = SITUACION[row.situacion] || { texto: row.situacion, color: "#555" };
        return (
            <span style={{ color: s.color, fontWeight: 600 }} title={row.gestiones_otro_cliente ? "Gestiones: " + row.gestiones_otro_cliente : ""}>
                {s.texto}
            </span>
        );
    };

    const audioTemplate = (row) => <Button icon="pi pi-play" className="p-button-rounded p-button-success p-button-text p-button-sm" tooltip="Escuchar la llamada" onClick={() => setAudio(row)} />;

    const segundosTemplate = (row) => (row.segundos != null ? row.segundos + " s" : "en curso");

    const pendientes = data ? data.resumen.reduce((n, r) => n + r.sin_gestion + r.otro_cliente, 0) : 0;

    return (
        <div className="p-grid">
            <Toast ref={toast} />
            <div className="p-col-12">
                <Card title="Auditoría: llamadas sin gestión">
                    <p style={{ marginTop: 0, color: "#555" }}>Llamadas grabadas en VICIdial que no tienen una gestión del mismo cliente en el CyC Web.</p>
                    <div className="p-fluid p-formgrid p-grid">
                        <div className="p-field p-col-12 p-md-3">
                            <label>Fecha</label>
                            <Calendar value={fecha} onChange={(e) => setFecha(e.value)} dateFormat="dd/mm/yy" maxDate={new Date()} showIcon />
                        </div>
                        <div className="p-field p-col-12 p-md-2">
                            <label>Usuario VICIdial</label>
                            <InputText value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="Todos" />
                        </div>
                        <div className="p-field p-col-12 p-md-2">
                            <label>Campaña</label>
                            <InputText value={campana} onChange={(e) => setCampana(e.target.value.toUpperCase())} placeholder="Todas" />
                        </div>
                        <div className="p-field p-col-12 p-md-2">
                            <label>Duración mínima (seg)</label>
                            <InputNumber value={minSeg} onValueChange={(e) => setMinSeg(e.value)} min={0} />
                        </div>
                        <div className="p-field p-col-12 p-md-3" style={{ display: "flex", alignItems: "flex-end", gap: "0.5rem" }}>
                            <Button label="Buscar" icon="pi pi-search" onClick={buscar} loading={cargando} />
                            <Button label="Exportar" icon="pi pi-file-excel" className="p-button-success" disabled={!data || !data.detalle.length} onClick={() => dt.current.exportCSV()} />
                        </div>
                    </div>

                    {data && (
                        <>
                            <p>
                                <b>{data.total_grabaciones}</b> llamadas grabadas el {moment(data.fecha).format("DD/MM/YYYY")} · <b style={{ color: "#c62828" }}>{pendientes}</b> sin gestión del cliente
                            </p>

                            <h4>Resumen por gestor</h4>
                            <DataTable value={data.resumen} className="p-datatable-sm p-datatable-gridlines" style={{ fontSize: "12px" }} scrollable scrollHeight="220px" emptyMessage="Sin llamadas">
                                <Column field="usuario" header="USUARIO" />
                                <Column field="nombre_usuario" header="NOMBRE" />
                                <Column field="llamadas" header="LLAMADAS" />
                                <Column field="con_gestion" header="CON GESTIÓN" />
                                <Column field="sin_gestion" header="SIN GESTIÓN" />
                                <Column field="otro_cliente" header="GESTIÓN DE OTRO CLIENTE" />
                            </DataTable>

                            <h4>Detalle</h4>
                            <DataTable
                                ref={dt}
                                value={data.detalle}
                                className="p-datatable-sm p-datatable-gridlines"
                                style={{ fontSize: "12px" }}
                                paginator
                                rows={20}
                                emptyMessage="Todas las llamadas tienen gestión"
                                exportFilename={`llamadas_sin_gestion_${data.fecha}`}
                                stripedRows
                            >
                                <Column field="inicio" header="FECHA Y HORA" sortable />
                                <Column field="usuario" header="USUARIO" sortable />
                                <Column field="nombre_usuario" header="NOMBRE" />
                                <Column field="dni" header="DNI" />
                                <Column field="telefono" header="TELÉFONO" />
                                <Column field="campana" header="CAMPAÑA" sortable />
                                <Column field="segundos" header="DURACIÓN" body={segundosTemplate} sortable />
                                <Column field="situacion" header="SITUACIÓN" body={situacionTemplate} sortable />
                                <Column field="gestiones_otro_cliente" header="GESTIÓN REGISTRADA (OTRO CLIENTE)" />
                                <Column header="AUDIO" body={audioTemplate} exportable={false} style={{ width: "70px", textAlign: "center" }} />
                            </DataTable>
                        </>
                    )}
                </Card>
            </div>

            <Dialog visible={!!audio} style={{ width: "480px" }} header="Audio de la llamada" modal onHide={() => setAudio(null)}>
                {audio && (
                    <div>
                        <p style={{ margin: "0 0 0.5rem" }}>
                            <b>Fecha:</b> {audio.inicio} &nbsp; <b>Teléfono:</b> {audio.telefono}
                        </p>
                        <p style={{ margin: "0 0 0.75rem" }}>
                            <b>Gestor:</b> {audio.usuario} {audio.nombre_usuario ? "- " + audio.nombre_usuario : ""} &nbsp; <b>DNI:</b> {audio.dni || "-"}
                        </p>
                        <audio key={audio.recording_id} src={urlAudio(audio)} controls autoPlay preload="auto" style={{ width: "100%" }} />
                        <div style={{ textAlign: "right", marginTop: "0.5rem" }}>
                            <a href={urlAudio(audio, true)} target="_blank" rel="noopener noreferrer">
                                Descargar MP3
                            </a>
                        </div>
                    </div>
                )}
            </Dialog>
        </div>
    );
};
