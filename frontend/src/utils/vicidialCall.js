// Datos de la llamada de VICIdial que llegan en el "Formulario Web":
// #/admin/vcdial/<lead_id>/<phone_number>/?ip=<server_ip>&epoch=<start_epoch>&user=<user>
// Se leen de la dirección actual al grabar la gestión, para enlazarla con su audio.

const valor = (v) => {
    if (v === undefined || v === null) return null;
    const s = decodeURIComponent(String(v)).trim();
    // VICIdial deja "--A--campo--B--" cuando la variable no tiene valor
    if (!s || /^--A--.*--B--$/.test(s)) return null;
    return s;
};

export const getVicidialCall = () => {
    const hash = window.location.hash || "";
    const match = hash.match(/^#\/admin\/vcdial\/([^/?]+)(?:\/([^/?]+))?\/?(\?.*)?$/);
    if (!match) return null;

    const params = new URLSearchParams(match[3] || "");
    const leadId = valor(match[1]);
    if (!leadId || !/^\d+$/.test(leadId)) return null;

    return {
        lead_id: leadId,
        phone_number: valor(match[2]),
        server_ip: valor(params.get("ip")),
        epoch: valor(params.get("epoch")),
        user: valor(params.get("user")),
    };
};
