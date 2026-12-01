-- Enlace entre cada gestión del CyC Web (gestion_tmk) y la grabación de la llamada en VICIdial.
-- gestion_tmk NO se modifica: esta tabla guarda la relación aparte.
-- Ejecutar en SISTEMAGEST (192.168.1.36, versión de prueba del CyC Web IVR).

CREATE TABLE IF NOT EXISTS `gestion_llamada_audio` (
  `id`               INT(11)          NOT NULL AUTO_INCREMENT,
  `id_gestion`       INT(11)          NOT NULL COMMENT 'gestion_tmk.id',
  `identificador`    VARCHAR(50)      NULL,
  `id_cartera`       INT(11)          NULL,
  `idpersonal`       INT(11)          NULL,
  -- Datos que llegan desde el Formulario Web de VICIdial
  `lead_id`          INT(10) UNSIGNED NULL,
  `phone_number`     VARCHAR(20)      NULL,
  `vicidial_user`    VARCHAR(20)      NULL,
  `server_ip`        VARCHAR(15)      NULL,
  `url_epoch`        INT(10) UNSIGNED NULL COMMENT 'start_epoch recibido en la URL',
  -- Datos de la llamada y la grabación (base asterisk de VICIdial)
  `recording_id`     INT(10) UNSIGNED NULL COMMENT 'recording_log.recording_id',
  `vicidial_id`      VARCHAR(20)      NULL COMMENT 'recording_log.vicidial_id',
  `uniqueid`         VARCHAR(20)      NULL COMMENT 'call_log.uniqueid',
  `caller_code`      VARCHAR(20)      NULL COMMENT 'call_log.caller_code',
  `channel`          VARCHAR(100)     NULL,
  `tipo_llamada`     VARCHAR(12)      NULL COMMENT 'MANUAL / PREDICTIVO',
  `inicio_llamada`   DATETIME         NULL,
  `seg_timbrado`     INT(11)          NULL,
  `seg_conversacion` INT(11)          NULL,
  `seg_total`        INT(11)          NULL,
  `filename`         VARCHAR(100)     NULL,
  `location`         VARCHAR(255)     NULL COMMENT 'URL del MP3',
  -- Control del enlace
  `estado`           VARCHAR(12)      NOT NULL DEFAULT 'PENDIENTE' COMMENT 'PENDIENTE / ENLAZADO / SIN_AUDIO',
  `intentos`         SMALLINT(6)      NOT NULL DEFAULT 0,
  `fecha_registro`   DATETIME         NOT NULL,
  `fecha_enlace`     DATETIME         NULL,
  PRIMARY KEY (`id`),
  KEY `idx_gla_id_gestion` (`id_gestion`),
  KEY `idx_gla_estado_fecha` (`estado`, `fecha_registro`),
  KEY `idx_gla_lead` (`lead_id`),
  KEY `idx_gla_recording` (`recording_id`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COLLATE=latin1_swedish_ci
  COMMENT='Enlace gestion_tmk <-> grabacion VICIdial';
