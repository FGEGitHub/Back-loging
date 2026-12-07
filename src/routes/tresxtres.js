import express from "express";
const router = express.Router();
import pool from "../database.js";
import {
  isLoggedIn,
  isLoggedInn,
  isLoggedInn2,
  isLoggedInn4
} from "../lib/auth.js";
import { sendWhatsappMessage } from "./whatsapclient.js";
import { getClient, isClientReady } from "./whatsapclient.js";
router.post("/equipo", async (req, res) => {
  const { equipo, jugadores, capitan } = req.body;

  if (!equipo || !jugadores || jugadores.length < 3) {
    return res.status(400).json({
      error: "Datos inválidos",
    });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const dnis = jugadores.map(j => j.dni);

    // Buscar DNIs existentes
    const existentes = await connection.query(
      `SELECT j.dni, e.nombre AS equipo
       FROM jugadores j
       JOIN equipos e ON j.id_equipo = e.id
       WHERE j.dni IN (?)`,
      [dnis]
    );



    // Crear equipo
    const equipoResult = await connection.query(
      `INSERT INTO equipos (nombre, edicion)
       VALUES (?, ?)`,
      [equipo, "Tercera"]
    );

    const idEquipo = equipoResult.insertId;

    let idCapitan = null;

    // Insertar jugadores
    for (const j of jugadores) {
      const jugadorResult = await connection.query(
        `INSERT INTO jugadores (
          nombre,
          apellido,
          dni,
          telefono,
          email,
          barrio,
          direccion,
          fecha_nacimiento,
          edad,
          federado,
          id_equipo
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          j.nombre,
          j.apellido,
          j.dni,
          j.telefono || null,
          j.email || null,
          j.barrio || null,
          j.direccion || null,
          j.fechaNacimiento || null,
          j.edad || null,
          j.federado === true ? 1 : 0,
          idEquipo,
        ]
      );

      // Guardar el ID del capitán
      if (String(j.dni) === String(capitan)) {
        idCapitan = jugadorResult.insertId;
      }
    }

    // Actualizar el equipo con el capitán
    if (idCapitan) {
      await connection.query(
        `UPDATE equipos
         SET id_capitan = ?
         WHERE id = ?`,
        [idCapitan, idEquipo]
      );
    }

    await connection.commit();

try {
  const saludos = [
    "Hola, te informamos que se registró un nuevo equipo.",
    "¡Buen día! Se ha registrado un nuevo equipo en el sistema.",
    "Hola, hay novedades: se registró un equipo nuevo.",
    "¡Atención! Se completó el registro de un nuevo equipo.",
    "Hola, te compartimos una actualización sobre las inscripciones."
  ];

  const saludo = saludos[Math.floor(Math.random() * saludos.length)];

  const nombresJugadores = jugadores
    .map(j => `${j.nombre} ${j.apellido || ""}`.trim())
    .join("\n- ");

  const mensaje = `${saludo}

⚽ *NUEVO EQUIPO REGISTRADO*

🏆 Equipo: ${equipo}
📋 Edición: Tercera
👥 Cantidad de jugadores: ${jugadores.length}

📝 *Integrantes:*
- ${nombresJugadores}

El registro se completó correctamente en el sistema.

Mensaje automático de notificación.`;

  await sendWhatsappMessage("5493794681596", mensaje);

} catch (errorWhatsapp) {
  console.error("Error al enviar WhatsApp:", errorWhatsapp);
}


    res.json({
      ok: true,
    });

  } catch (error) {
    await connection.rollback();
    console.error(error);

    res.status(500).json({
      error: "Error en el servidor",
    });
  } finally {
    connection.release();
  }
});



router.get("/traertorneo/:id", async (req, res) => {
  try {
    const { id } = req.params;

    // Traer datos del torneo (incluye clasificacion)
    const [torneo] = await pool.query(
      "SELECT clasificacion FROM torneos WHERE id = ?",
      [id]
    );

    const zonas = await pool.query(
      "SELECT * FROM zonas_3x3 WHERE id_torneo = ?",
      [id]
    );

    const participaciones =
      zonas.length > 0
        ? await pool.query(
            "SELECT * FROM participacion_3x3 WHERE id_zona IN (?)",
            [zonas.map((z) => z.id)]
          )
        : [];

    const equipos =
      participaciones.length > 0
        ? await pool.query(
            "SELECT * FROM equipos WHERE id IN (?)",
            [participaciones.map((p) => p.id_equipo)]
          )
        : [];

    const partidos = await pool.query(
      "SELECT * FROM partidos_3x3 WHERE id_torneo = ?",
      [id]
    );

    res.json({
      clasificacion: torneo?.clasificacion || 0,
      zonas,
      participaciones,
      equipos,
      partidos,
    });
  } catch (error) {
    console.error("Error en traerTorneo:", error);
    res.status(500).json({ error: "Error al traer torneo" });
  }
});

router.get("/equipos-con-jugadores", async (req, res) => {
  try {
    const equipos = await pool.query(`
      SELECT *
      FROM equipos
      ORDER BY nombre
    `);

    const jugadores = await pool.query(`
      SELECT *
      FROM jugadores
      ORDER BY nombre
    `);

    // Agrupar jugadores por equipo
    const jugadoresPorEquipo = {};

    jugadores.forEach((jugador) => {
      if (!jugadoresPorEquipo[jugador.id_equipo]) {
        jugadoresPorEquipo[jugador.id_equipo] = [];
      }

      jugadoresPorEquipo[jugador.id_equipo].push(jugador);
    });

    // Agregar el arreglo de jugadores a cada equipo
    const resultado = equipos.map((equipo) => ({
      ...equipo,
      jugadores: jugadoresPorEquipo[equipo.id] || [],
    }));

    res.json(resultado);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al obtener equipos con jugadores",
    });
  }
});

router.post("/guardarZonasTorneo", async (req, res) => {
  const { id_torneo, zonas } = req.body;

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // Buscar zonas existentes del torneo
    const zonasExistentes = await connection.query(
      `
      SELECT id
      FROM zonas_3x3
      WHERE id_torneo = ?
      `,
      [id_torneo]
    );

    // Borrar participaciones anteriores
    for (const zona of zonasExistentes) {
      await connection.query(
        `
        DELETE FROM participacion_3x3
        WHERE id_zona = ?
        `,
        [zona.id]
      );
    }

    // Borrar zonas anteriores
    await connection.query(
      `
      DELETE FROM zonas_3x3
      WHERE id_torneo = ?
      `,
      [id_torneo]
    );

    // Crear nuevamente las zonas
    for (let i = 0; i < zonas.length; i++) {
      const zona = zonas[i];

      const zonaResult = await connection.query(
        `
        INSERT INTO zonas_3x3
        (
          nombre,
          id_torneo
        )
        VALUES (?, ?)
        `,
        [
          zona.nombre,
          id_torneo
        ]
      );

      const idZona = zonaResult.insertId;

      // Guardar equipos participantes
      for (let j = 0; j < zona.equipos.length; j++) {
        const equipo = zona.equipos[j];

        await connection.query(
          `
          INSERT INTO participacion_3x3
          (
            id_equipo,
            id_zona
          )
          VALUES (?, ?)
          `,
          [
            equipo.id_equipo,
            idZona
          ]
        );
      }
    }

    await connection.commit();

    res.json({
      ok: true
    });

  } catch (error) {
    await connection.rollback();

    console.error(error);

    res.status(500).json({
      ok: false,
      error: "Error al guardar zonas"
    });

  } finally {
    connection.release();
  }
});

router.get("/torneos/:id/estado", async (req, res) => {
  try {
    const { id } = req.params;

    const zonas = await pool.query(
      `
      SELECT id
      FROM zonas_3x3
      WHERE id_torneo = ?
      LIMIT 1
      `,
      [id]
    );

    res.json({
      tieneZonas: zonas.length > 0
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Error" });
  }
});






router.post("/borrarPlayoffs", async (req, res) => {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const { id_torneo } = req.body;
console.log("Eliminando playoffs del torneo:", id_torneo);
    await connection.query(
      `
      DELETE FROM partidos_playoffs
      WHERE id_torneo = ?
      `,
      [id_torneo]
    );

    await connection.commit();

    res.json({
      ok: true,
      mensaje: "Playoffs eliminados correctamente."
    });
  } catch (error) {
    await connection.rollback();
    console.log(error);

    res.status(500).json({
      ok: false,
      error: error.message
    });
  } finally {
    connection.release();
  }
});





router.post("/guardarClasificacion",async(req,res)=>{

const {id_torneo,clasificacion}=req.body;

await pool.query(
`
UPDATE torneos
SET clasificacion=?
WHERE id=?
`,
[clasificacion,id_torneo]
);

res.json({ok:true});

});


function generarBracketSeeds(n) {
  const brackets = {
    2: [1, 2],
    4: [1, 4, 2, 3],
    8: [1, 8, 4, 5, 3, 6, 2, 7],
    16: [
      1,16,8,9,
      5,12,4,13,
      3,14,6,11,
      7,10,2,15
    ],
    32: [
      1,32,16,17,
      8,25,9,24,
      5,28,12,21,
      4,29,13,20,
      3,30,14,19,
      6,27,11,22,
      7,26,10,23,
      2,31,15,18
    ]
  };

  return brackets[n];
}

router.post("/generarPlayoff", async (req, res) => {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const {
      id_torneo,
      clasificados,
      cruces,
      libre
    } = req.body;

    console.log("Generando playoff con datos:", req.body);

    if (!id_torneo || !clasificados?.length) {
      throw new Error("Datos incompletos para generar playoff");
    }

    await connection.query(
      `
      DELETE FROM partidos_playoffs
      WHERE id_torneo = ?
      `,
      [id_torneo]
    );

    const cantidad = clasificados.length;

    let instanciaInicial;

    switch (cantidad) {
      case 2:
        instanciaInicial = "Final";
        break;
      case 4:
        instanciaInicial = "Semifinal";
        break;
      case 8:
        instanciaInicial = "Cuartos";
        break;
      case 16:
        instanciaInicial = "8vos";
        break;
      case 32:
        instanciaInicial = "16vos";
        break;
      default:
        throw new Error(
          "Cantidad de clasificados inválida"
        );
    }

    const rondas = [
      "16vos",
      "8vos",
      "Cuartos",
      "Semifinal",
      "Final"
    ];

    const indiceInicial =
      rondas.indexOf(instanciaInicial);

    /*
    =====================================
    USAR LOS CRUCES DEL FRONT
    =====================================
    */

 const orden =
  generarBracketSeeds(clasificados.length);

const crucesGenerados = [];

for (let i = 0; i < orden.length; i += 2) {
  const seedLocal = orden[i];
  const seedVisitante = orden[i + 1];

  const local =
    clasificados[seedLocal - 1];

  const visitante =
    clasificados[seedVisitante - 1];

  crucesGenerados.push({
    local: local.equipo.id,
    visitante: visitante.equipo.id,
    nombre_local: local.equipo.nombre,
    nombre_visitante:
      visitante.equipo.nombre
  });
}

    console.log(
      "Cruces generados:",
      crucesGenerados
    );

    /*
    =====================================
    CREAR PRIMERA RONDA
    =====================================
    */

    let rondaActual = [];

    for (
      let i = 0;
      i < crucesGenerados.length;
      i++
    ) {
      const result =
        await connection.query(
          `
          INSERT INTO partidos_playoffs
          (
            id_torneo,
            instancia,
            numero_partido,
            id_equipo_local,
            id_equipo_visitante
          )
          VALUES (?,?,?,?,?)
          `,
          [
            id_torneo,
            instanciaInicial,
            i + 1,
            crucesGenerados[i].local,
            crucesGenerados[i].visitante
          ]
        );

      rondaActual.push(
        result.insertId
      );
    }

    /*
    =====================================
    EQUIPO LIBRE
    =====================================
    */

    if (libre) {
      const result =
        await connection.query(
          `
          INSERT INTO partidos_playoffs
          (
            id_torneo,
            instancia,
            numero_partido,
            id_equipo_local,
            ganador,
            estado
          )
          VALUES (?,?,?,?,?,?)
          `,
          [
            id_torneo,
            instanciaInicial,
            crucesGenerados.length + 1,
            libre.equipo.id,
            libre.equipo.id,
            "Finalizado"
          ]
        );

      rondaActual.push(
        result.insertId
      );
    }

    /*
    =====================================
    CREAR SIGUIENTES RONDAS
    =====================================
    */

    for (
      let nivel = indiceInicial + 1;
      nivel < rondas.length;
      nivel++
    ) {
      const siguienteRonda = [];

      let numero = 1;

      for (
        let i = 0;
        i < rondaActual.length;
        i += 2
      ) {
        const origenLocal =
          rondaActual[i];

        const origenVisitante =
          rondaActual[i + 1] ||
          null;

        const result =
          await connection.query(
            `
            INSERT INTO partidos_playoffs
            (
              id_torneo,
              instancia,
              numero_partido,
              origen_local,
              origen_visitante
            )
            VALUES (?,?,?,?,?)
            `,
            [
              id_torneo,
              rondas[nivel],
              numero++,
              origenLocal,
              origenVisitante
            ]
          );

        siguienteRonda.push(
          result.insertId
        );
      }

      rondaActual =
        siguienteRonda;
    }

    await connection.commit();

    res.json({
      ok: true,
      mensaje:
        "Playoff generado correctamente",
      torneo: id_torneo,
      primera_ronda:
        instanciaInicial,
      cruces_generados:
        crucesGenerados
    });
  } catch (error) {
    await connection.rollback();

    console.log(error);

    res.status(500).json({
      ok: false,
      error: error.message
    });
  } finally {
    connection.release();
  }
});

router.post("/resultadoPlayoff", async (req, res) => {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const {
      id_partido,
      goles_local,
      goles_visitante,
      id_ganador
    } = req.body;

    const [partido] =
      await connection.query(
        `
        SELECT *
        FROM partidos_playoffs
        WHERE id = ?
        `,
        [id_partido]
      );

    if (!partido) {
      throw new Error(
        "Partido no encontrado"
      );
    }

    if (
      !partido.id_equipo_local ||
      !partido.id_equipo_visitante
    ) {
      throw new Error(
        "El partido todavía no tiene ambos equipos."
      );
    }

    let ganador;

    if (
      Number(goles_local) >
      Number(goles_visitante)
    ) {
      ganador =
        partido.id_equipo_local;
    } else if (
      Number(goles_visitante) >
      Number(goles_local)
    ) {
      ganador =
        partido.id_equipo_visitante;
    } else {
      if (!id_ganador) {
        throw new Error(
          "El partido terminó empatado y debe informarse el ganador."
        );
      }

      ganador = id_ganador;
    }

    await connection.query(
      `
      UPDATE partidos_playoffs
      SET
        goles_local = ?,
        goles_visitante = ?,
        ganador = ?,
        estado = 'Finalizado'
      WHERE id = ?
      `,
      [
        goles_local,
        goles_visitante,
        ganador,
        id_partido
      ]
    );

    await connection.query(
      `
      UPDATE partidos_playoffs
      SET
        id_equipo_local =
          CASE
            WHEN origen_local = ?
            THEN ?
            ELSE id_equipo_local
          END,

        id_equipo_visitante =
          CASE
            WHEN origen_visitante = ?
            THEN ?
            ELSE id_equipo_visitante
          END
      WHERE
        origen_local = ?
        OR origen_visitante = ?
      `,
      [
        id_partido,
        ganador,
        id_partido,
        ganador,
        id_partido,
        id_partido
      ]
    );

    await connection.commit();

    res.json({
      ok: true,
      ganador
    });
  } catch (err) {
    await connection.rollback();

    console.log(err);

    res.status(500).json({
      ok: false,
      error: err.message
    });
  } finally {
    connection.release();
  }
});

router.get("/traerplayoffs/:id_torneo", async (req, res) => {
  try {
    const { id_torneo } = req.params;

    const rows = await pool.query(`
      SELECT
        p.*,
        el.nombre AS nombre_local,
        ev.nombre AS nombre_visitante,
        eg.nombre AS nombre_ganador
      FROM partidos_playoffs p
      LEFT JOIN equipos el ON el.id = p.id_equipo_local
      LEFT JOIN equipos ev ON ev.id = p.id_equipo_visitante
      LEFT JOIN equipos eg ON eg.id = p.ganador
      WHERE p.id_torneo=?
      ORDER BY
        FIELD(instancia,'16vos','8vos','Cuartos','Semifinal','Final'),
        numero_partido
    `,[id_torneo]);

    res.json(rows);

  } catch(err){
    console.log(err);
    res.status(500).json(err);
  }
});

router.post("/verificarjugador", async (req, res) => {
  const { dni } = req.body;

  const jugador = await pool.query(
    `
    SELECT j.nombre,
           j.apellido,
           e.nombre AS equipo
    FROM jugadores j
    INNER JOIN equipos e ON e.id = j.id_equipo
    WHERE j.dni = ? and e.edicion="Tercera"
    LIMIT 1
    `,
    [dni]
  );

  if (jugador.length > 0)  {
    return res.json({
      registrado: true,
      nombre: jugador.nombre,
      apellido: jugador.apellido,
      equipo: jugador.equipo,
    });
  }

  res.json({
    registrado: false,
  });
});


router.get("/traerJugadores", async (req, res) => {
  try {
    const rows = await pool.query(`
      SELECT 
        j.*,
        e.nombre AS equipo,
           e.edicion,
          
        CASE
          WHEN j.id = e.id_capitan THEN 1
          ELSE 0
        END AS capitan
      FROM jugadores j
      LEFT JOIN equipos e
        ON j.id_equipo = e.id
      ORDER BY e.nombre, j.apellido, j.nombre
    `);
    res.json(rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({
      mensaje: "Error al traer jugadores",
    });
  }
});

router.post("/actualizarAgregadoWhatsApp", async (req, res) => {
  try {
    const { id, agregado } = req.body;

    if (!id || !["Si", "No"].includes(agregado)) {
      return res.status(400).json({
        mensaje: "Datos incorrectos",
      });
    }

    if (agregado === "Si") {
      await pool.query(
        `UPDATE jugadores
         SET agregado = ?,
             fecha_agregado = CONVERT_TZ(NOW(), @@session.time_zone, '-03:00')
         WHERE id = ?`,
        ["Si", id]
      );
    } else {
      await pool.query(
        `UPDATE jugadores
         SET agregado = ?,
             fecha_agregado = NULL
         WHERE id = ?`,
        ["No", id]
      );
    }

    return res.json({
      mensaje: "Estado actualizado correctamente",
      id,
      agregado,
    });

  } catch (error) {
    console.error("Error actualizando agregado:", error);

    return res.status(500).json({
      mensaje: "Error al actualizar el estado",
    });
  }
});


router.post("/crearTorneo", async (req, res) => {
  try {
    const { nombre } = req.body;

    const result = await pool.query(
      `
      INSERT INTO torneos (nombre)
      VALUES (?)
      `,
      [nombre]
    );

    res.json({
      ok: true,
 
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      error: "Error al crear torneo",
    });
  }
});




router.get("/traertablas/:id", async (req, res) => {
  try {
    const { id } = req.params;

    // =====================================
    // 1. TRAER ZONAS DEL TORNEO
    // =====================================

    const zonas = await pool.query(
      "SELECT * FROM zonas_3x3 WHERE id_torneo = ?",
      [id]
    );

    const resultado = [];

    // =====================================
    // 2. RECORRER CADA ZONA
    // =====================================

    for (const zona of zonas) {

      // Equipos pertenecientes a la zona
      const participaciones = await pool.query(
        `
        SELECT id_equipo
        FROM participacion_3x3
        WHERE id_zona = ?
        `,
        [zona.id]
      );

      const equiposIds = participaciones.map((p) =>
        Number(p.id_equipo)
      );

      // =====================================
      // 3. TRAER NOMBRES DE EQUIPOS
      // =====================================

      let equipos = [];

      if (equiposIds.length > 0) {
        equipos = await pool.query(
          `
          SELECT id, nombre
          FROM equipos
          WHERE id IN (?)
          `,
          [equiposIds]
        );
      }

      const equiposMap = {};

      equipos.forEach((e) => {
        equiposMap[e.id] = e.nombre;
      });

      // =====================================
      // 4. INICIALIZAR TABLA
      // =====================================

      const tabla = {};

      equiposIds.forEach((idEquipo) => {
        tabla[idEquipo] = {
          equipo: equiposMap[idEquipo] || "Sin nombre",
          puntos: 0,
          goles_favor: 0,
          goles_contra: 0,
          diferencia: 0,
          jugados: 0,
        };
      });

      // =====================================
      // 5. TRAER PARTIDOS DE LA ZONA
      //    E INTERZONALES DE SUS EQUIPOS
      // =====================================

      let partidos = [];

      if (equiposIds.length > 0) {
        partidos = await pool.query(
          `
          SELECT *
          FROM partidos_3x3
          WHERE id_torneo = ?
          AND (
            id_zona = ?
            OR (
              tipo_partido = 'interzonal'
              AND (
                id_equipo_1 IN (?)
                OR id_equipo_2 IN (?)
              )
            )
          )
          ORDER BY id ASC
          `,
          [id, zona.id, equiposIds, equiposIds]
        );
      }

      // =====================================
      // 6. TRAER NOMBRES DE TODOS LOS EQUIPOS
      //    QUE PARTICIPAN EN LOS PARTIDOS
      // =====================================

      const idsDePartidos = [
        ...new Set(
          partidos.flatMap((p) => [
            Number(p.id_equipo_1),
            Number(p.id_equipo_2),
          ])
        ),
      ];

      if (idsDePartidos.length > 0) {
        const equiposPartidos = await pool.query(
          `
          SELECT id, nombre
          FROM equipos
          WHERE id IN (?)
          `,
          [idsDePartidos]
        );

        equiposPartidos.forEach((e) => {
          equiposMap[e.id] = e.nombre;
        });
      }

      // =====================================
      // 7. PROCESAR PARTIDOS
      // =====================================

      partidos.forEach((p) => {

        // No contabilizar partidos sin resultado
        if (
          p.goles_1 === null ||
          p.goles_2 === null ||
          p.goles_1 === undefined ||
          p.goles_2 === undefined ||
          p.goles_1 === "" ||
          p.goles_2 === ""
        ) {
          return;
        }

        const g1 = Number(p.goles_1);
        const g2 = Number(p.goles_2);

        if (
          !Number.isFinite(g1) ||
          !Number.isFinite(g2) ||
          !Number.isInteger(g1) ||
          !Number.isInteger(g2) ||
          g1 < 0 ||
          g2 < 0
        ) {
          return;
        }

        const e1 = tabla[p.id_equipo_1];
        const e2 = tabla[p.id_equipo_2];

        // =================================
        // PARTIDOS INTERZONALES
        // =================================

        if (p.tipo_partido === "interzonal") {

          // Si equipo 1 pertenece a esta zona
          if (e1) {
            e1.jugados++;

            e1.goles_favor += g1;
            e1.goles_contra += g2;

            if (g1 > g2) {
              e1.puntos += 3;
            } else if (g1 === g2) {
              e1.puntos += 1;
            }
          }

          // Si equipo 2 pertenece a esta zona
          if (e2) {
            e2.jugados++;

            e2.goles_favor += g2;
            e2.goles_contra += g1;

            if (g2 > g1) {
              e2.puntos += 3;
            } else if (g1 === g2) {
              e2.puntos += 1;
            }
          }

          return;
        }

        // =================================
        // PARTIDOS NORMALES DE ZONA
        // =================================

        if (!e1 || !e2) return;

        e1.jugados++;
        e2.jugados++;

        e1.goles_favor += g1;
        e1.goles_contra += g2;

        e2.goles_favor += g2;
        e2.goles_contra += g1;

        if (g1 > g2) {
          e1.puntos += 3;
        } else if (g2 > g1) {
          e2.puntos += 3;
        } else {
          e1.puntos++;
          e2.puntos++;
        }
      });

      // =====================================
      // 8. CALCULAR DIFERENCIA DE GOLES
      // =====================================

      Object.values(tabla).forEach((e) => {
        e.diferencia = e.goles_favor - e.goles_contra;
      });

      // =====================================
      // 9. ORDENAR TABLA
      // =====================================

      const tablaOrdenada = Object.values(tabla).sort((a, b) => {
        if (b.puntos !== a.puntos) {
          return b.puntos - a.puntos;
        }

        if (b.diferencia !== a.diferencia) {
          return b.diferencia - a.diferencia;
        }

        return b.goles_favor - a.goles_favor;
      });

      // =====================================
      // 10. FORMATEAR PARTIDOS
      // =====================================

      const partidosFormateados = partidos.map((p) => ({
        id: p.id,

        equipo1:
          equiposMap[p.id_equipo_1] || "Equipo 1",

        equipo2:
          equiposMap[p.id_equipo_2] || "Equipo 2",

        goles1: p.goles_1,
        goles2: p.goles_2,

        tipo_partido: p.tipo_partido || "zona",
      }));

      // =====================================
      // 11. AGREGAR ZONA AL RESULTADO
      // =====================================

      resultado.push({
        id: zona.id,
        zona: zona.nombre || `Zona ${zona.id}`,
        tabla: tablaOrdenada,
        partidos: partidosFormateados,
      });
    }

    // =====================================
    // 12. ÚLTIMO PARTIDO GLOBAL
    // =====================================

    let ultimoPartido = null;

    const ultimo = await pool.query(
      `
      SELECT *
      FROM partidos_3x3
      WHERE id_torneo = ?
      ORDER BY id DESC
      LIMIT 1
      `,
      [id]
    );

    if (ultimo.length > 0) {
      const p = ultimo[0];

      const equiposUltimo = await pool.query(
        `
        SELECT id, nombre
        FROM equipos
        WHERE id IN (?, ?)
        `,
        [p.id_equipo_1, p.id_equipo_2]
      );

      const map = {};

      equiposUltimo.forEach((e) => {
        map[e.id] = e.nombre;
      });

      ultimoPartido = {
        id: p.id,

        equipo1:
          map[p.id_equipo_1] || "Equipo 1",

        equipo2:
          map[p.id_equipo_2] || "Equipo 2",

        goles1: p.goles_1,
        goles2: p.goles_2,

        tipo_partido: p.tipo_partido || "zona",
      };
    }

    // =====================================
    // 13. RESPUESTA
    // =====================================

    return res.json({
      zonas: resultado,
      ultimoPartido,
    });

  } catch (error) {
    console.error("Error en traertablas:", error);

    return res.status(500).json({
      error: "Error en tablas",
    });
  }
});






router.post("/guardarpartido", async (req, res) => {
  try {
    const {
      id_partido,
      id_torneo,
      id_zona,
      id_equipo_1,
      id_equipo_2,
      goles_1,
      goles_2,
      tipo_partido = "zona",
    } = req.body;

    // =====================================
    // VALIDACIONES BÁSICAS
    // =====================================

    if (
      !id_torneo ||
      !id_equipo_1 ||
      !id_equipo_2 ||
      goles_1 === "" ||
      goles_2 === "" ||
      goles_1 === undefined ||
      goles_2 === undefined
    ) {
      return res.status(400).json({
        error: "Faltan datos obligatorios",
      });
    }

    if (
      !Number.isInteger(Number(goles_1)) ||
      !Number.isInteger(Number(goles_2)) ||
      Number(goles_1) < 0 ||
      Number(goles_2) < 0
    ) {
      return res.status(400).json({
        error: "Los goles deben ser números enteros positivos",
      });
    }

    if (Number(id_equipo_1) === Number(id_equipo_2)) {
      return res.status(400).json({
        error: "Un equipo no puede jugar contra sí mismo",
      });
    }

    if (!["zona", "interzonal"].includes(tipo_partido)) {
      return res.status(400).json({
        error: "Tipo de partido inválido",
      });
    }

    // =====================================
    // VERIFICAR PARTICIPACIÓN DE EQUIPOS
    // =====================================

    const participaciones = await pool.query(
      `
      SELECT
        p.id_equipo,
        p.id_zona
      FROM participacion_3x3 p
      INNER JOIN zonas_3x3 z ON z.id = p.id_zona
      WHERE z.id_torneo = ?
      AND p.id_equipo IN (?, ?)
      `,
      [id_torneo, id_equipo_1, id_equipo_2]
    );

    if (participaciones.length !== 2) {
      return res.status(400).json({
        error: "Uno o ambos equipos no pertenecen al torneo",
      });
    }

    const participacion1 = participaciones.find(
      (p) => Number(p.id_equipo) === Number(id_equipo_1)
    );

    const participacion2 = participaciones.find(
      (p) => Number(p.id_equipo) === Number(id_equipo_2)
    );

    if (!participacion1 || !participacion2) {
      return res.status(400).json({
        error: "No se encontraron los equipos",
      });
    }

    // =====================================
    // VALIDAR TIPO DE PARTIDO
    // =====================================

    let zona = null;

    if (tipo_partido === "zona") {

      if (!id_zona) {
        return res.status(400).json({
          error: "Debe indicar la zona",
        });
      }

      if (
        Number(participacion1.id_zona) !== Number(id_zona) ||
        Number(participacion2.id_zona) !== Number(id_zona)
      ) {
        return res.status(400).json({
          error: "Los equipos deben pertenecer a la zona indicada",
        });
      }

      zona = id_zona;

    } else {

      if (
        Number(participacion1.id_zona) ===
        Number(participacion2.id_zona)
      ) {
        return res.status(400).json({
          error: "Un interzonal debe enfrentar equipos de distintas zonas",
        });
      }

      zona = null;
    }

    // =====================================
    // ACTUALIZAR PARTIDO EXISTENTE
    // =====================================

    if (id_partido) {

      const existente = await pool.query(
        `
        SELECT id
        FROM partidos_3x3
        WHERE id = ?
        AND id_torneo = ?
        `,
        [id_partido, id_torneo]
      );

      if (!existente.length) {
        return res.status(404).json({
          error: "Partido no encontrado",
        });
      }

      await pool.query(
        `
        UPDATE partidos_3x3
        SET
          id_zona = ?,
          id_equipo_1 = ?,
          id_equipo_2 = ?,
          goles_1 = ?,
          goles_2 = ?,
          tipo_partido = ?
        WHERE id = ?
        `,
        [
          zona,
          id_equipo_1,
          id_equipo_2,
          Number(goles_1),
          Number(goles_2),
          tipo_partido,
          id_partido,
        ]
      );

      return res.json({
        message: "Partido actualizado",
        id_partido,
      });
    }

    // =====================================
    // CREAR NUEVO PARTIDO
    // =====================================

    const resultado = await pool.query(
      `
      INSERT INTO partidos_3x3
      (
        id_torneo,
        id_zona,
        id_equipo_1,
        id_equipo_2,
        goles_1,
        goles_2,
        tipo_partido
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      [
        id_torneo,
        zona,
        id_equipo_1,
        id_equipo_2,
        Number(goles_1),
        Number(goles_2),
        tipo_partido,
      ]
    );

 return res.json({
  message: "Partido actualizado",
  id_partido: String(id_partido),
});

  } catch (error) {
    console.error("Error al guardar partido:", error);

    return res.status(500).json({
      error: "Error al guardar partido",
    });
  }
});



router.get("/traerequipos2/:id_torneo", async (req, res) => {
  const { id_torneo } = req.params;

  const equipos = await pool.query(`
    SELECT *
    FROM equipos where edicion="Tercera"
  `);

  const jugadores = await pool.query(`
    SELECT *
    FROM jugadores
  `);

  const confirmaciones = await pool.query(`
    SELECT id_equipo
    FROM confirmaciones_3x3
    WHERE id_torneo = ?
  `, [id_torneo]);

  const resultado = equipos.map((eq) => ({
    ...eq,

    confirmado: confirmaciones.some(
      (c) => c.id_equipo == eq.id
    ),

    jugadores: jugadores.filter(
      (j) => j.id_equipo == eq.id
    ),
  }));

  res.json(resultado);
});




router.post("/generar-fixture", async (req, res) => {
  const { id_torneo, partidos } = req.body;

  if (
    !id_torneo ||
    !Array.isArray(partidos) ||
    partidos.length === 0
  ) {
    return res.status(400).json({
      error: "Datos del fixture incompletos",
    });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // Verificar que el torneo exista
    const torneo = await connection.query(
      `SELECT id FROM torneos WHERE id = ?`,
      [id_torneo]
    );

    if (!torneo.length) {
      throw new Error("El torneo no existe");
    }

    // Verificar si ya existen partidos
    const existentes = await connection.query(
      `
      SELECT id
      FROM partidos_3x3
      WHERE id_torneo = ?
      LIMIT 1
      `,
      [id_torneo]
    );

    if (existentes.length > 0) {
      throw new Error(
        "Este torneo ya tiene partidos generados"
      );
    }

    // Validar partidos antes de insertar
    for (const p of partidos) {
      if (
        !p.id_equipo_1 ||
        !p.id_equipo_2 ||
        Number(p.id_equipo_1) === Number(p.id_equipo_2)
      ) {
        throw new Error("Hay partidos con equipos inválidos");
      }

      if (!["zona", "interzonal"].includes(
        p.tipo_partido || "zona"
      )) {
        throw new Error("Tipo de partido inválido");
      }
    }

    const valores = partidos.map((p, index) => [
      id_torneo,
      p.id_zona || null,
      p.id_equipo_1,
      p.id_equipo_2,
      null,
      null,
      p.tipo_partido || "zona",
      "pendiente",
      p.orden || index + 1,
    ]);

    await connection.query(
      `
      INSERT INTO partidos_3x3
      (
        id_torneo,
        id_zona,
        id_equipo_1,
        id_equipo_2,
        goles_1,
        goles_2,
        tipo_partido,
        estado,
        orden
      )
      VALUES ?
      `,
      [valores]
    );

    await connection.commit();

    return res.json({
      ok: true,
      mensaje: "Fixture generado correctamente",
      cantidad: partidos.length,
    });

  } catch (error) {
    await connection.rollback();

    console.error("Error al generar fixture:", error);

    return res.status(400).json({
      ok: false,
      error: error.message || "Error al generar el fixture",
    });

  } finally {
    connection.release();
  }
});




router.post("/partidos-3x3/:id/estado", async (req, res) => {
  const { id } = req.params;
  const { estado } = req.body;
  console.log("LLEGÓ PUT:", req.params.id, req.body);
  const estadosValidos = [
    "pendiente",
    "proximo",
    "jugando",
    "finalizado",
  ];

  if (!estadosValidos.includes(estado)) {
    return res.status(400).json({
      error: "Estado inválido",
    });
  }

  let connection;

  try {
    connection = await pool.getConnection();

    await connection.beginTransaction();

    // Buscar y bloquear el partido
    const [partidos] = await connection.query(
      `
      SELECT id, id_torneo, estado
      FROM partidos_3x3
      WHERE id = ?
      FOR UPDATE
      `,
      [id]
    );

    if (!partidos.length) {
      await connection.rollback();

      return res.status(404).json({
        error: "Partido no encontrado",
      });
    }

    const partido = partidos[0];

    // Bloquear el torneo para evitar actualizaciones simultáneas
    await connection.query(
      `
      SELECT id
      FROM torneos
      WHERE id = ?
      FOR UPDATE
      `,
      [partido.id_torneo]
    );

    // Máximo dos partidos jugando
    if (estado === "jugando") {
      const [jugando] = await connection.query(
        `
        SELECT id
        FROM partidos_3x3
        WHERE id_torneo = ?
          AND estado = 'jugando'
          AND id <> ?
        `,
        [partido.id_torneo, id]
      );

      if (jugando.length >= 2) {
        await connection.rollback();

        return res.status(400).json({
          error: "Ya hay dos partidos en juego.",
        });
      }
    }

    // Máximo dos partidos próximos
    if (estado === "proximo") {
      const [proximos] = await connection.query(
        `
        SELECT id
        FROM partidos_3x3
        WHERE id_torneo = ?
          AND estado = 'proximo'
          AND id <> ?
        `,
        [partido.id_torneo, id]
      );

      if (proximos.length >= 2) {
        await connection.rollback();

        return res.status(400).json({
          error: "Ya hay dos partidos próximos seleccionados.",
        });
      }
    }

    // Actualizar estado y fechas
    await connection.query(
      `
      UPDATE partidos_3x3
      SET
        estado = ?,

        fecha_inicio = CASE
          WHEN ? = 'jugando'
            THEN COALESCE(fecha_inicio, NOW())
          ELSE fecha_inicio
        END,

        fecha_fin = CASE
          WHEN ? = 'finalizado'
            THEN NOW()
          ELSE NULL
        END

      WHERE id = ?
      `,
      [estado, estado, estado, id]
    );

    await connection.commit();

    return res.json({
      ok: true,
      mensaje: "Estado actualizado correctamente",
      id_partido: Number(id),
      estado,
    });

  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error("Error al actualizar estado:", error);

    return res.status(500).json({
      error: "Error al actualizar el estado",
    });

  } finally {
    if (connection) {
      connection.release();
    }
  }
});

router.post("/confirmarInvitacion", async (req, res) => {
  try {
    const {
      id_torneo,
      id_equipo
    } = req.body;

    const existe = await pool.query(
      `
      SELECT *
      FROM confirmaciones_3x3
      WHERE id_torneo = ?
      AND id_equipo = ?
      `,
      [
        id_torneo,
        id_equipo
      ]
    );

    if (existe.length > 0) {
      return res.json({
        ok: true,
        mensaje: "Ya estaba confirmado"
      });
    }

    await pool.query(
      `
      INSERT INTO confirmaciones_3x3
      (
        id_torneo,
        id_equipo
      )
      VALUES (?,?)
      `,
      [
        id_torneo,
        id_equipo
      ]
    );

    res.json({
      ok: true,
      mensaje: "Equipo confirmado"
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      ok: false,
      mensaje: "Error al confirmar invitación"
    });
  }
});




router.get("/traertorneos", async (req, res) => {
  const torneos = await pool.query("SELECT * FROM torneos");

  res.json(torneos);
});

router.post("/torneos", async (req, res) => {
  const { nombre, zonas } = req.body;

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. Crear torneo
    const torneoResult = await connection.query(
      "INSERT INTO torneos (nombre) VALUES (?)",
      [nombre]
    );

    const idTorneo = torneoResult.insertId;

    // 2. Crear zonas + guardar equipos
    for (let i = 0; i < zonas.length; i++) {
      const zona = zonas[i];

      // crear zona
      const zonaResult = await connection.query(
        "INSERT INTO zonas_3x3 (nombre, id_torneo) VALUES (?, ?)",
        [zona.nombre, idTorneo]
      );

      const idZona = zonaResult.insertId;

      // 3. insertar equipos en la zona
      for (let j = 0; j < zona.equipos.length; j++) {
        const equipo = zona.equipos[j];

        await connection.query(
          "INSERT INTO participacion_3x3 (id_equipo, id_zona) VALUES (?, ?)",
          [equipo.id, idZona]
        );
      }
    }

    await connection.commit();

    res.json({
      ok: true,
  
    });

  } catch (error) {
    await connection.rollback();
    console.error(error);
    res.status(500).json({ error: "Error al crear torneo completo" });
  } finally {
    connection.release();
  }
});



router.post("/crear-partido", async (req, res) => {
  const {
    id_torneo,
    id_zona,
    id_equipo_1,
    id_equipo_2,
    tipo_partido = "zona",
  } = req.body;

  if (
    !id_torneo ||
    !id_equipo_1 ||
    !id_equipo_2 ||
    Number(id_equipo_1) === Number(id_equipo_2)
  ) {
    return res.status(400).json({
      error: "Datos del partido incompletos o inválidos",
    });
  }

  if (!["zona", "interzonal"].includes(tipo_partido)) {
    return res.status(400).json({
      error: "Tipo de partido inválido",
    });
  }

  try {
    const participaciones = await pool.query(
      `
      SELECT p.id_equipo, p.id_zona
      FROM participacion_3x3 p
      INNER JOIN zonas_3x3 z ON z.id = p.id_zona
      WHERE z.id_torneo = ?
      AND p.id_equipo IN (?, ?)
      `,
      [id_torneo, id_equipo_1, id_equipo_2]
    );

    if (participaciones.length !== 2) {
      return res.status(400).json({
        error: "Uno o ambos equipos no pertenecen al torneo",
      });
    }

    const participacion1 = participaciones.find(
      p => Number(p.id_equipo) === Number(id_equipo_1)
    );

    const participacion2 = participaciones.find(
      p => Number(p.id_equipo) === Number(id_equipo_2)
    );

    if (!participacion1 || !participacion2) {
      return res.status(400).json({
        error: "No se encontraron los equipos",
      });
    }

    let zona = null;

    if (tipo_partido === "zona") {
      if (
        !id_zona ||
        Number(participacion1.id_zona) !== Number(id_zona) ||
        Number(participacion2.id_zona) !== Number(id_zona)
      ) {
        return res.status(400).json({
          error: "Los equipos deben pertenecer a la zona indicada",
        });
      }

      zona = id_zona;
    } else {
      if (
        Number(participacion1.id_zona) ===
        Number(participacion2.id_zona)
      ) {
        return res.status(400).json({
          error: "Un interzonal debe enfrentar equipos de distintas zonas",
        });
      }
    }

    const resultado = await pool.query(
      `
      INSERT INTO partidos_3x3
      (
        id_torneo,
        id_zona,
        id_equipo_1,
        id_equipo_2,
        goles_1,
        goles_2,
        tipo_partido,
        estado
      )
      VALUES (?, ?, ?, ?, NULL, NULL, ?, 'pendiente')
      `,
      [
        id_torneo,
        zona,
        id_equipo_1,
        id_equipo_2,
        tipo_partido,
      ]
    );

    return res.json({
      ok: true,
      id_partido: resultado.insertId,
      mensaje: "Partido creado correctamente",
    });

  } catch (error) {
    console.error("Error al crear partido:", error);

    return res.status(500).json({
      error: "Error al crear el partido",
    });
  }
});

export default router;