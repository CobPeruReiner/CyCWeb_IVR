// Conexión de solo consulta a la base de VICIdial ("amarillo", 192.168.1.30 / asterisk).
// Se usa para encontrar la grabación de la llamada de cada gestión.
const dotenv = require("dotenv");
const { Sequelize } = require("sequelize");

dotenv.config({ path: "./.env" });

const isConfigured = Boolean(process.env.DB_HOST_AMARILLO && process.env.DB_NAME_AMARILLO);

const dbAmarillo = isConfigured
  ? new Sequelize({
      dialect: "mysql",
      host: process.env.DB_HOST_AMARILLO,
      port: process.env.DB_PORT_AMARILLO || 3306,
      username: process.env.DB_USER_AMARILLO,
      password: process.env.DB_PASSWORD_AMARILLO,
      database: process.env.DB_NAME_AMARILLO,
      logging: false,
      define: { timestamps: false },
      pool: { max: 3, min: 0, acquire: 8000, idle: 10000 },
    })
  : null;

module.exports = { dbAmarillo };
