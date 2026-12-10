import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { COMP_CODIGOS, COMP_DESCRIPCIONES } from "../constants/registroCodigos.js";
import { obtenerCompetencias } from "../services/curriculumService.js";
import { obtenerCompetenciasMallaCurso } from "../services/mallaCursoService.js";
import {
  guardarEvidenciaEstudiante,
  guardarRegistroAspecto,
  guardarRegistroCalificaciones,
  guardarRegistroNota,
  obtenerEvidenciasCurso,
  obtenerInstrumentosFirestore,
  obtenerRegistroAspectos,
  obtenerRegistroCalificaciones,
  obtenerPlanificacionesDetalladas,
  obtenerRegistroNotas,
  leerRegistroNotaNube,
  auth,
  puedeEscribirLocal,
} from "../firebase";
import { conTiempoLimite, quitarPendiente, registrarPendiente } from "../services/pendientesLocales.js";
import { registrarFuentePendientes } from "../services/pendientesSesion.js";
import { subirNotaSinPisar } from "../services/subidaPendientes.js";
import { msDeFecha } from "../utils/conflictoNota.js";
import { reponerNombres } from "../utils/seudonimosIA.js";
import AvisoSeudonimos from "../components/AvisoSeudonimos.jsx";
import { avisosGradoDelCurso } from "../services/planCurso.js";
import { dosDecimales, evidenciasVigentes, validarPonderacion } from "../services/hiloPedagogico.js";
import { obtenerAvanceCurricular, obtenerResultadosCurso } from "../services/avanceCurricularService.js";
import { obtenerActividadesPorCurso } from "../services/actividadesService.js";
import { construirInformeCurso, htmlInformeCurso, periodoDeFecha } from "../services/informesSeguimiento.js";
import { fechaLocalISO } from "../services/hiloPedagogico.js";
import { obtenerAsistenciaCurso, obtenerSuspensiones } from "../services/asistenciaService.js";
import { calendarioParaFecha, proximaEntregaReportes } from "../data/calendarioEscolarMINERD.js";
import { fechaRD } from "../utils/fechaRD.js";
import { escribirExpedienteConLimite } from "../services/expedienteEstudianteService.js";
import { esperarOFallar } from "../utils/vigilarEscritura.js";
import { aceptarCalculoAutomatico } from "../services/registroService.js";
import { esRegistroAnecdotico } from "../utils/registroAnecdotico.js";
import { escHtml } from "../utils/html.js";
import { revisarListaEstudiantes } from "../utils/listaEstudiantes.js";
import AvisoListaEstudiantes from "../components/AvisoListaEstudiantes.jsx";
import DesgloseNota from "../components/DesgloseNota.jsx";
import { desgloseCelda, referenciasDePlanes } from "../utils/desgloseNota.js";
import { MINIMO_APROBATORIO, calcularResumenEstudiante, celdasDeDetalle, detalleDesdeIndicadores, completivaAplica, extraordinariaAplica, mostrarDecimales, mostrarPeriodo, normalizarNotasCompetencias, notaFinalPeriodo, rpInvalida } from "../utils/resumenCalificaciones.js";
import { columnasDelRegistro } from "../utils/bloquesCompetencia.js";
import { aceptarCalculo, editarCelda, estadoCalculoCF, notasCalculadas, textoIndicador, vistaEnColumnas } from "../utils/registroVista.js";
import { aceptarCalculoConLectura, estadoBotonGuardar, estadoLecturaNotasHilo, estadoLecturaRegistro, escrituraNotasIndicadorPermitida, escrituraRegistroPermitida, notasPendientesParaGuardar, subirNotasIndicador } from "../utils/registroGuardado.js";
import { depurarDatosLegado, idEstudiante, idsAmbiguosEstudiante, idsLegadoEstudiante } from "../utils/idEstudiante.js";
import { useAuth } from "../context/AuthContext.jsx";
import { AIService } from "../services/ai/AIService.js";
import { buildAIContext } from "../services/ai/ContextBuilder.js";
import { EventTracker } from "../services/ai/learning/EventTracker.js";
import { LEARNING_EVENTS, AGENT_IDS } from "../services/ai/knowledge/KnowledgeTypes.js";
import "../RegistroPage.css";

const DIAS = ["L", "M", "I", "J", "V"];
const ESTADOS_ASISTENCIA = ["", "P", "A", "T", "E"];

// PR b: tras escribir una nota, su base en la nube cambió: hasta leerla de nuevo, no se sabe
const refrescarBaseNube = (baseRef, nota) => {
  delete baseRef.current[nota.notaId];
  leerRegistroNotaNube(nota.cursoId, nota.notaId)
    .then((d) => { baseRef.current[nota.notaId] = d ? (msDeFecha(d.actualizadoEn) || null) : null; })
    .catch(() => {});
};

// Pieza 1/2: cómo se describe una nota por indicador sin subir (aviso y «Cerrar sesión»)
const describirNotaPendiente = (nota, nombres = {}, nombreCurso = "este curso") =>
  `Nota por indicador de ${nombres[nota.estudianteId] || "un estudiante"} (${nombreCurso}): ${nota.valorObtenido === "" ? "vacía" : nota.valorObtenido}`;

// Qué va en la casilla RP (Art. 48 Párrafo I, Secundaria). Se escribe la nota
// final del período tras la recuperación, nunca solo los puntos sueltos.
const TEXTO_RP = "Recuperación (solo si P < 70): escribe la nota final del período = P + lo obtenido en la recuperación. No escribas solo los puntos de la recuperación. Una RP menor que P sale en rojo y no cuenta hasta que la corrijas.";
// RP < P casi siempre es un error de captura (se escribieron solo los puntos).
// La regla vive en el punto único (rpInvalida): mientras sea inválida no cuenta.
const rpMenorQueP = (celda) => rpInvalida(celda || {});
const SEMANAS_ASISTENCIA = 6;

const MESES_ESCOLAR = [
  "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
];

const MESES_NUMERO = {
  Enero: 0,
  Febrero: 1,
  Marzo: 2,
  Abril: 3,
  Mayo: 4,
  Junio: 5,
  Agosto: 7,
  Septiembre: 8,
  Octubre: 9,
  Noviembre: 10,
  Diciembre: 11,
};

const REGISTRO_DRAFT_PREFIX = "docenteos_registro_borrador_v1";

// 6 semanas × 5 días laborables para cubrir todos los meses del calendario.
const crearMesVacio = () => Array.from({ length: SEMANAS_ASISTENCIA }, () => Array(5).fill(""));

const normalizarSemanasAsistencia = (semanas = []) =>
  Array.from({ length: SEMANAS_ASISTENCIA }, (_, semanaIdx) =>
    Array.from({ length: 5 }, (_, diaIdx) => semanas?.[semanaIdx]?.[diaIdx] ?? "")
  );

function obtenerAniosEscolares(anioEscolar) {
  const anios = String(anioEscolar || "").match(/\d{4}/g)?.map(Number) || [];
  const actual = new Date().getFullYear();
  if (anios.length >= 2) return [anios[0], anios[1]];
  if (anios.length === 1) return [anios[0], anios[0] + 1];
  return [actual, actual + 1];
}

function crearAnioEscolarPorDefecto() {
  const inicio = new Date().getFullYear();
  return `${inicio}-${inicio + 1}`;
}

function obtenerAnioParaMes(mes, anioEscolar) {
  const [inicio, fin] = obtenerAniosEscolares(anioEscolar);
  return ["Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"].includes(mes) ? inicio : fin;
}

function crearCalendarioMes(mes, anioEscolar) {
  const mesNumero = MESES_NUMERO[mes];
  if (mesNumero === undefined) return crearMesVacio().map((semana) => semana.map(() => null));

  const anio = obtenerAnioParaMes(mes, anioEscolar);
  const primerDia = new Date(anio, mesNumero, 1);
  const ultimoDia = new Date(anio, mesNumero + 1, 0).getDate();
  const desplazamientoLunes = (primerDia.getDay() + 6) % 7;

  return Array.from({ length: SEMANAS_ASISTENCIA }, (_, semanaIdx) =>
    DIAS.map((_, diaIdx) => {
      const diaMes = 1 - desplazamientoLunes + semanaIdx * 7 + diaIdx;
      return diaMes >= 1 && diaMes <= ultimoDia ? diaMes : null;
    })
  );
}

// Fecha ISO → posición en la cuadrícula mensual (misma aritmética que
// crearCalendarioMes). null si cae fuera del calendario escolar o en finde.
const NOMBRE_MES_POR_NUMERO = Object.fromEntries(
  Object.entries(MESES_NUMERO).map(([nombre, num]) => [num, nombre])
);
function posicionEnCuadricula(fechaISO, anioEscolar) {
  const d = new Date(`${String(fechaISO).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const mes = NOMBRE_MES_POR_NUMERO[d.getMonth()];
  if (!mes) return null; // julio: fuera del año escolar
  if (obtenerAnioParaMes(mes, anioEscolar) !== d.getFullYear()) return null;
  const diaIdx = (d.getDay() + 6) % 7;
  if (diaIdx > 4) return null; // fin de semana
  const desplazamientoLunes = (new Date(d.getFullYear(), d.getMonth(), 1).getDay() + 6) % 7;
  const semanaIdx = Math.floor((d.getDate() - 1 + desplazamientoLunes) / 7);
  if (semanaIdx < 0 || semanaIdx >= SEMANAS_ASISTENCIA) return null;
  return { mes, semanaIdx, diaIdx };
}

const crearAsistenciaParaEstudiantes = (estudiantes) =>
  estudiantes.map((est) => ({
    id: est.id,
    nombre: est.nombre,
    meses: Object.fromEntries(MESES_ESCOLAR.map((m) => [m, crearMesVacio()])),
  }));

const calcAsistenciaMes = (semanas, calendario = null) => {
  const flat = normalizarSemanasAsistencia(semanas).flatMap((semana, semanaIdx) =>
    semana.filter((_, diaIdx) => calendario?.[semanaIdx]?.[diaIdx] !== null)
  );
  const total    = flat.filter((x) => x !== "").length;
  const excusas  = flat.filter((x) => x === "E").length;
  // 2 excusas = 1 P
  const presentes = flat.filter((x) => x === "P").length + Math.floor(excusas / 2);
  const pct = total > 0 ? Math.round((presentes / total) * 100) : null;
  return { presentes, excusas, total, pct };
};

const competenciasFallback = [
  {
    nombre: "Competencia 1",
    periodos: [
      { p: 74, rp: 82 },
      { p: 78, rp: 85 },
      { p: 80, rp: 88 },
      { p: 84, rp: 90 },
    ],
  },
  {
    nombre: "Competencia 2",
    periodos: [
      { p: 68, rp: 76 },
      { p: 72, rp: 80 },
      { p: 76, rp: 83 },
      { p: 79, rp: 86 },
    ],
  },
  {
    nombre: "Competencia 3",
    periodos: [
      { p: 83, rp: 86 },
      { p: 86, rp: 88 },
      { p: 87, rp: 90 },
      { p: 90, rp: 92 },
    ],
  },
  {
    nombre: "Competencia 4",
    periodos: [
      { p: 58, rp: 66 },
      { p: 64, rp: 71 },
      { p: 69, rp: 77 },
      { p: 73, rp: 81 },
    ],
  },
];

function promedio(nums) {
  const valores = nums.filter((n) => typeof n === "number" && !Number.isNaN(n));
  if (!valores.length) return 0;
  return Math.round(valores.reduce((a, b) => a + b, 0) / valores.length);
}

function clasificarEstado(valor) {
  if (valor >= MINIMO_APROBATORIO) return "Aprobado";
  if (valor >= 60) return "En recuperación";
  return "Reprobado";
}

function badgeClase(valor) {
  if (valor === "P") return "presente";
  if (valor === "A") return "ausente";
  if (valor === "T") return "tardanza";
  if (valor === "E") return "excusa";
  return "vacio";
}

// Códigos CE oficiales MINERD por asignatura — Nivel Secundario

function normalizarEstudiantesRegistro(estudiantes = []) {
  return estudiantes.map((est, indice) => ({
    ...est,
    id: idEstudiante(est, indice),
  }));
}

function calcularAsistenciaAcumulada(registro) {
  if (!registro?.meses) return null;
  const marcas = MESES_ESCOLAR.flatMap((m) => (registro.meses?.[m] ?? crearMesVacio()).flat());
  const total = marcas.filter((x) => x !== "").length;
  if (!total) return null;
  const excusas = marcas.filter((x) => x === "E").length;
  const presentes = marcas.filter((x) => x === "P").length + Math.floor(excusas / 2);
  return Math.round((presentes / total) * 100);
}

function getDraftKey(cursoId) {
  return `${REGISTRO_DRAFT_PREFIX}:${cursoId}`;
}

function RegistroPage({
  onVolver,
  curso,
  estudiantesCurso = [],
  estudiante = null,
  cursoAutomatico = false,
  onAbrirPerfil = null,
  onActualizarCurso = null,
}) {
  const { formulario } = useAuth();
  const cursoNombre = curso?.nombre || "Curso sin seleccionar";
  const centro = curso?.centro || formulario.centro || "Pendiente de completar";
  const grado = curso?.grado || "";
  const seccion = curso?.seccion || "";
  const area = curso?.area || "";
  const docente = curso?.docente || formulario.nombreDocente || "Pendiente de completar";
  const mes = curso?.mes || new Date().toLocaleDateString("es-DO", { month: "long" });
  const periodo = curso?.periodo || "";
  const anioEscolar = curso?.anioEscolar || formulario.periodo || crearAnioEscolarPorDefecto();

  const estudiantes = useMemo(() => {
    const base = estudiantesCurso.length > 0
      ? estudiantesCurso
      : curso?.estudiantesDetalle?.length
        ? curso.estudiantesDetalle
        : curso?.estudiantes?.length
          ? curso.estudiantes
          : []; // sin lista: vacío y con aviso, nunca nombres de ejemplo
    return normalizarEstudiantesRegistro(base);
  }, [curso, estudiantesCurso]);

  const [tabActiva, setTabActiva] = useState("Resumen");
  const [periodoActivo] = useState("Periodo 1");
  // Informe para coordinación: "" = año completo; por defecto, el período en curso
  const [periodoInforme, setPeriodoInforme] = useState(null);
  const [mesActivo, setMesActivo] = useState("Agosto");
  const [asistencia, setAsistencia] = useState(
    crearAsistenciaParaEstudiantes(estudiantes)
  );
  const [competencias, setCompetencias] = useState(competenciasFallback);
  const [mallaCompetencias, setMallaCompetencias] = useState({ estado: "cargando", fuente: "" });

  useEffect(() => {
    const nivel = curso?.nivel;
    const grado = curso?.grado || curso?.nombre?.split(" ").slice(0, 2).join(" ");
    const areaRaw = curso?.area || curso?.asignatura;
    if (!areaRaw) return;

    // Primero aplicar fallback estático desde COMP_CODIGOS + COMP_DESCRIPCIONES
    // para que el docente vea los códigos oficiales MINERD inmediatamente.
    const codigosFallback = COMP_CODIGOS[areaRaw] || COMP_CODIGOS[areaRaw?.trim()] || [];
    if (codigosFallback.length) {
      setCompetencias(codigosFallback.map((cod) => ({
        id: cod,
        nombre: COMP_DESCRIPCIONES[cod] || cod,
        indicadoresLogro: [],
        contenidos: {},
      })));
    }

    // F7 (César): las columnas son las competencias de la malla oficial
    // (curricularContent, la misma del generador); cada indicador va a la de
    // su competencia. Sin malla, se queda lo de antes y la C.F. no se calcula
    // desde los indicadores (aviso visible).
    setMallaCompetencias({ estado: "cargando", fuente: "" });
    obtenerCompetenciasMallaCurso(curso || {}).then(({ competencias: comps, fuente }) => {
      if (comps.length) {
        setCompetencias(comps.map((c) => ({
          id: c.id,
          nombre: c.descripcion || COMP_DESCRIPCIONES[c.id] || c.id,
          competenciaFundamental: c.competenciaFundamental || c.fundamental || "",
          indicadoresLogro: c.indicadoresLogro || [],
          contenidos: c.contenidos || {},
        })));
        setMallaCompetencias({ estado: "ok", fuente });
        return;
      }
      setMallaCompetencias({ estado: "sin_malla", fuente });
      // Luego actualizar desde Firestore si hay datos del currículo importado
      if (!nivel || !grado) return;
      obtenerCompetencias(nivel, grado, areaRaw).then((comps) => {
        if (comps?.length) {
          setCompetencias(comps.map((c) => ({
            id: c.id,
            nombre: c.descripcion || COMP_DESCRIPCIONES[c.id] || c.id,
            competenciaFundamental: c.competenciaFundamental || c.fundamental || "",
            indicadoresLogro: c.indicadoresLogro || [],
            contenidos: c.contenidos || {},
          })));
        }
      });
    }).catch((err) => {
      setMallaCompetencias({ estado: "error", fuente: err?.message || "error de lectura" });
    });
    // Recarga las competencias al cambiar de curso. curso?.id identifica el
    // curso de forma única: sus campos (área/grado/nivel) cambian junto con el
    // id, así que depender del id basta y evita recargas por cambios de
    // referencia del objeto sin cambio real de curso.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curso?.id]);
  const [observaciones, setObservaciones] = useState({});
  const [notasEstudiantes, setNotasEstudiantes] = useState({});
  // Planes atados a este curso que son de otro grado (se revisa al abrir, no solo al atar)
  const [avisosGrado, setAvisosGrado] = useState({ lista: [], error: "" });
  // Etapa 1: referencias de los planes («Plan: … · Clase N») para el desglose de la
  // celda, de la MISMA lectura de planes (solo lectura, no se guarda en ningún sitio)
  const [planesDesglose, setPlanesDesglose] = useState({});
  useEffect(() => {
    let vivo = true;
    setAvisosGrado({ lista: [], error: "" });
    setPlanesDesglose({});
    if (!curso?.id) return undefined;
    obtenerPlanificacionesDetalladas()
      .then((r) => {
        if (!vivo) return;
        setAvisosGrado({ lista: avisosGradoDelCurso(r?.data || [], curso), error: r?.success === false ? "error de lectura" : "" });
        setPlanesDesglose(referenciasDePlanes(r?.data || []));
      })
      .catch((e) => { if (vivo) setAvisosGrado({ lista: [], error: e?.message || "error de lectura" }); });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- el curso cambia junto con su id
  }, [curso?.id]);
  // Columnas de calificación = bloques del registro oficial (Secundaria). Solo
  // presentación: lo guardado sigue por competencia (src/utils/registroVista.js).
  const registroColumnas = useMemo(
    () => columnasDelRegistro(competencias, { nivel: curso?.nivel || "Secundaria", area: curso?.area || curso?.asignatura || "" }),
    [competencias, curso?.nivel, curso?.area, curso?.asignatura]
  );
  const [evaluacionesInstrumentos, setEvaluacionesInstrumentos] = useState({});
  const [registroAspectos, setRegistroAspectos] = useState([]);
  const [registroNotas, setRegistroNotas] = useState({});
  const [evidenciasCurso, setEvidenciasCurso] = useState([]);
  const [instrumentosCurso, setInstrumentosCurso] = useState([]);
  const [filtroEvidenciaEst, setFiltroEvidenciaEst] = useState("Todos");
  const [filtroEvidenciaTipo, setFiltroEvidenciaTipo] = useState("Todos");
  const [estadoNotasAspectos, setEstadoNotasAspectos] = useState("idle");
  // F7 — C.F. desde las notas por indicador: listo = cursoId ya cargado
  const [registroListo, setRegistroListo] = useState("");
  const [hiloListo, setHiloListo] = useState("");
  // Lecturas del hilo que fallaron (aspectos, notas por indicador, instrumentos):
  // sin ellas el mapa de celdas sale vacío y vaciaría las celdas automáticas
  const [errorHilo, setErrorHilo] = useState({ cursoId: "", motivo: "" });
  const [resultadosCurso, setResultadosCurso] = useState({ cursoId: "", lista: [], error: "" });
  const [avisoCF, setAvisoCF] = useState(null);
  // Etapa 1 — desglose de una casilla. Solo pantalla: no entra en crearPayloadRegistro
  // ni en ningún guardado (abrirlo no dispara el autoguardado)
  const [celdaDesglose, setCeldaDesglose] = useState(null); // { estId, nombre, columna, periodo }
  // Abrir no escribe nada: autoguardado y borrador solo tras un cambio del docente
  const [cambioDocente, setCambioDocente] = useState(false);
  const marcarCambio = () => setCambioDocente(true);
  // Lectura del registro desde la nube: sin «ok» no se escribe nada (2026-12-01)
  const [lecturaRegistro, setLecturaRegistro] = useState({ cursoId: "", estado: "cargando", motivo: "" });
  // Última lectura conocida, para el guardado al desmontar (un efecto de limpieza no ve el estado nuevo)
  const lecturaRegistroRef = useRef(lecturaRegistro);
  useEffect(() => { lecturaRegistroRef.current = lecturaRegistro; }, [lecturaRegistro]);
  const notasPendientesRef = useRef({});
  // Pieza 2: hay cambios del docente en el registro que la nube aún no confirmó
  const registroSucioRef = useRef(false);
  // PR b: por nota, el actualizadoEn de la nube que se leyó (la BASE). Un reintento solo
  // escribe si la nube sigue en esa base; si otro la cambió, conflicto (conflictoNota.js).
  // null = no existía; sin entrada = no se sabe (entonces, ante otro valor, conflicto).
  const baseNubeRef = useRef({});
  const versionRegistroRef = useRef(0);
  // Nombres para describir lo pendiente («Cerrar sesión» y el aviso de la pieza 1)
  const nombresEstudiantesRef = useRef({});
  const subidaSesionRef = useRef({ crearPayload: () => ({}), puedeEscribirRegistro: false, nombreCurso: "este curso" });
  const estudiantesModificadosRef = useRef(new Set());
  const [guardando, setGuardando] = useState(false);
  const [mensajeGuardado, setMensajeGuardado] = useState(null);
  // Estado del guardado en la nube: visible, nunca callado
  const [estadoNube, setEstadoNube] = useState(null);

  // IA — Asistente pedagógico
  const [iaTexto, setIaTexto] = useState("");
  const [iaGenerando, setIaGenerando] = useState(false);
  const [iaError, setIaError] = useState(null);
  const iaRef = useRef(null);
  const registroCargadoRef = useRef(false);

  const cursoId = curso?.id || "registro-general";
  // Lectura de las notas por indicador del hilo: sin «ok» no se escriben (2026-12-02)
  const lecturaNotasHilo = estadoLecturaNotasHilo({ cursoId, hiloListo, errorHilo });
  const lecturaNotasHiloRef = useRef(lecturaNotasHilo);
  useEffect(() => { lecturaNotasHiloRef.current = lecturaNotasHilo; }, [lecturaNotasHilo]);
  const lecturaNube = estadoLecturaRegistro(lecturaRegistro, cursoId);
  const puedeEscribirRegistro = escrituraRegistroPermitida(lecturaRegistro, cursoId);
  const draftKey = getDraftKey(cursoId);

  // Fase 9 — avance curricular por indicador (carga perezosa al abrir el tab)
  const [avanceCurricular, setAvanceCurricular] = useState(null);
  useEffect(() => {
    if (tabActiva !== "Indicadores") return;
    let vivo = true;
    obtenerAvanceCurricular({ cursoId: curso?.id || "", sinCache: true })
      .then((av) => { if (vivo) setAvanceCurricular(av); })
      .catch(() => { if (vivo) setAvanceCurricular({ porIndicador: [], totalResultados: 0 }); });
    return () => { vivo = false; };
  }, [tabActiva, curso?.id]);

  // HITO 3.1 — enlace Modo Aula → Registro: el pase de lista guardado por día
  // se vuelca sobre la cuadrícula mensual al abrir la pestaña Asistencia.
  // El dato de Modo Aula MANDA sobre esas celdas (es lo más fresco); las
  // celdas de días sin lista pasada no se tocan.
  const [suspensionesDocencia, setSuspensionesDocencia] = useState([]);
  useEffect(() => {
    if (tabActiva !== "Asistencia" || !curso?.id) return;
    let vivo = true;
    // Suspensiones (ADP, cooperativa, fenómeno atmosférico): nota del mes
    obtenerSuspensiones().then((susp) => { if (vivo) setSuspensionesDocencia(susp); });
    obtenerAsistenciaCurso(curso.id).then((dias) => {
      if (!vivo || !dias.length) return;
      const LETRA = { presente: "P", ausente: "A", tarde: "T", excusa: "E" };
      setAsistencia((prev) => {
        const next = prev.map((est) => ({ ...est, meses: { ...est.meses } }));
        const filaPorId = new Map(next.map((est, i) => [String(est.id), i]));
        for (const dia of dias) {
          const pos = posicionEnCuadricula(dia.fecha, anioEscolar);
          if (!pos) continue;
          for (const [estId, estado] of Object.entries(dia.marcas || {})) {
            const i = filaPorId.get(String(estId));
            const letra = LETRA[estado];
            if (i === undefined || !letra) continue;
            const semanas = normalizarSemanasAsistencia(next[i].meses[pos.mes]);
            semanas[pos.semanaIdx] = [...semanas[pos.semanaIdx]];
            semanas[pos.semanaIdx][pos.diaIdx] = letra;
            next[i].meses = { ...next[i].meses, [pos.mes]: semanas };
          }
        }
        return next;
      });
    });
    return () => { vivo = false; };
  }, [tabActiva, curso?.id, anioEscolar]);

  // Código de indicador → texto corto, desde los aspectos ya cargados del curso
  const textosIndicador = useMemo(() => {
    const m = new Map();
    for (const a of registroAspectos) {
      const cod = String(a.indicadorId || "").trim().toUpperCase().replace(/\s+/g, "");
      if (cod && !m.has(cod)) m.set(cod, a.aspectoVisible || a.nombre || "");
    }
    return m;
  }, [registroAspectos]);

  const aplicarRegistroGuardado = (data) => {
    if (!data) return;
    if (data.notasEstudiantes) setNotasEstudiantes(data.notasEstudiantes);
    if (data.asistencia) {
      setAsistencia(
        data.asistencia.map((est) => ({
          ...est,
          meses: Object.fromEntries(
            MESES_ESCOLAR.map((mes) => [mes, normalizarSemanasAsistencia(est.meses?.[mes])])
          ),
        }))
      );
    }
    if (data.observaciones)    setObservaciones(data.observaciones);
    if (data.evaluacionesInstrumentos) setEvaluacionesInstrumentos(data.evaluacionesInstrumentos);
  };

  // F7 — C.F. desde las notas por indicador, EN MEMORIA (columna = competencia de
  // la malla, período = fecha del resultado). Regla 12: no pisa lo puesto a mano.
  // Abrir solo calcula y muestra; se guarda con el próximo cambio del docente.
  const calculoCF = useMemo(() => {
    if (mallaCompetencias.estado !== "ok" || registroListo !== cursoId || hiloListo !== cursoId) return null;
    if (resultadosCurso.cursoId !== cursoId || resultadosCurso.error) return null;
    if (errorHilo.cursoId === cursoId && errorHilo.motivo) return null;
    const notasLista = Object.values(registroNotas);
    const sinCompetencia = new Set();
    let sinPeriodo = 0;
    // Etapa 1: el detalle de cada estudiante es el MISMO cálculo que da sus celdas
    // (celdasDeDetalle): el desglose de una casilla no puede dar otro número
    const detalles = {};
    const celdas = Object.fromEntries(estudiantes.map((est, i) => {
      const { resultados } = depurarDatosLegado({ resultados: resultadosCurso.lista }, idsAmbiguosEstudiante(est, i));
      const detalle = detalleDesdeIndicadores({
        competencias, aspectos: registroAspectos, instrumentos: instrumentosCurso, resultados,
        notas: notasLista, ids: [est.id, ...idsLegadoEstudiante(est, i, { cursoId })], nivel: curso?.nivel || "Secundaria",
      });
      detalles[est.id] = detalle;
      const r = celdasDeDetalle(detalle);
      r.sinCompetencia.forEach((c) => sinCompetencia.add(c));
      sinPeriodo += r.sinPeriodo;
      return [est.id, r.celdas];
    }));
    return { celdas, detalles, sinCompetencia: [...sinCompetencia], sinPeriodo };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- curso cambia junto con cursoId
  }, [mallaCompetencias.estado, registroListo, hiloListo, cursoId, resultadosCurso, errorHilo, registroNotas, estudiantes, competencias, registroAspectos, instrumentosCurso]);

  // «cargando» / «error» / «listo»: solo con «listo» se escriben las celdas
  // automáticas y el expediente (antes, guardar mientras cargaba las vaciaba)
  const estadoCF = useMemo(() => estadoCalculoCF({
    cursoId, mallaEstado: mallaCompetencias.estado, resultados: resultadosCurso, hilo: errorHilo, calculoListo: Boolean(calculoCF),
  }), [cursoId, mallaCompetencias.estado, resultadosCurso, errorHilo, calculoCF]);

  // Lo que se guardaría (por competencia, con la C.F. calculada) y lo que se ve (bloques)
  const notasGuardables = useMemo(() => {
    const ids = new Set([...Object.keys(notasEstudiantes), ...Object.keys(calculoCF?.celdas || {})]);
    const salida = {};
    for (const id of ids) {
      const guardadas = notasEstudiantes[id];
      const celdas = calculoCF?.celdas?.[id] || {};
      if (!guardadas && !Object.keys(celdas).length) continue;
      salida[id] = notasCalculadas(guardadas, { registro: registroColumnas, celdas, estadoCalculo: estadoCF.estado, sinMalla: Boolean(estadoCF.sinMalla) });
    }
    return salida;
  }, [notasEstudiantes, calculoCF, registroColumnas, estadoCF.estado, estadoCF.sinMalla]);
  const notasVista = useMemo(
    () => Object.fromEntries(Object.entries(notasGuardables).map(([id, notas]) => [id, vistaEnColumnas(notas, registroColumnas)])),
    [notasGuardables, registroColumnas]
  );

  const crearPayloadRegistro = useCallback(() => ({
    cursoId,
    area,
    grado,
    seccion,
    anioEscolar,
    nivel: "secundaria",
    notasEstudiantes: notasGuardables,
    asistencia,
    observaciones,
    evaluacionesInstrumentos,
    updatedAt: new Date().toISOString(),
  }), [cursoId, area, grado, seccion, anioEscolar, notasGuardables, asistencia, observaciones, evaluacionesInstrumentos]);

  const guardarBorradorLocal = useCallback(() => {
    // Sin lectura «ok» tampoco se guarda borrador: luego podría ganarle a la nube
    if (!cursoId || !cambioDocente || !puedeEscribirRegistro) return;
    // Pieza 2: después de «Cerrar sesión» (al desmontar) no se escribe nada en local
    if (!puedeEscribirLocal()) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify(crearPayloadRegistro()));
    } catch {
      // Si localStorage falla, el botón Guardar sigue intentando persistir.
    }
  }, [cursoId, cambioDocente, puedeEscribirRegistro, draftKey, crearPayloadRegistro]);

  useEffect(() => {
    setAsistencia((prev) => {
      const prevPorId = new Map(prev.map((item) => [item.id, item]));
      return estudiantes.map((est) => ({
        ...(prevPorId.get(est.id) || {
          id: est.id,
          meses: Object.fromEntries(MESES_ESCOLAR.map((m) => [m, crearMesVacio()])),
        }),
        id: est.id,
        nombre: est.nombre,
        meses: Object.fromEntries(
          MESES_ESCOLAR.map((mes) => [
            mes,
            normalizarSemanasAsistencia(prevPorId.get(est.id)?.meses?.[mes]),
          ])
        ),
      }));
    });
  }, [estudiantes]);

  // Cargar registro guardado al abrir
  useEffect(() => {
    if (!cursoId) return;
    registroCargadoRef.current = false;
    setCambioDocente(false);

    try {
      const borrador = localStorage.getItem(draftKey);
      if (borrador) aplicarRegistroGuardado(JSON.parse(borrador));
    } catch {
      // El borrador local no debe bloquear el registro.
    }

    setRegistroListo("");
    setLecturaRegistro({ cursoId, estado: "cargando", motivo: "" });
    obtenerRegistroCalificaciones(cursoId)
      .then(({ data }) => {
        if (data) aplicarRegistroGuardado(data);
        setLecturaRegistro({ cursoId, estado: "ok", motivo: "" });
      })
      .catch((error) => {
        // Sin lectura no se escribe nada: guardar subiría campos vacíos encima de la nube
        console.error("[Registro] No se pudo leer el registro de la nube:", error);
        setLecturaRegistro({ cursoId, estado: "error", motivo: error?.message || "error de lectura" });
      })
      .finally(() => {
        registroCargadoRef.current = true;
        setRegistroListo(cursoId);
      });
  }, [cursoId, draftKey]);

  useEffect(() => {
    if (!cursoId) return;
    let activo = true;

    Promise.all([
      obtenerRegistroAspectos(cursoId),
      obtenerRegistroNotas(cursoId),
      obtenerEvidenciasCurso(cursoId),
      obtenerInstrumentosFirestore().catch(() => ({ success: false, data: [] })),
    ]).then(([aspectosRes, notasRes, evidenciasRes, instrumentosRes]) => {
      if (!activo) return;
      // Las lecturas devuelven { success: false, data: <copia local> } al fallar:
      // si alguna falló, el cálculo queda en «error» y no se tocan las celdas
      const fallidas = [
        aspectosRes?.success === false && "aspectos",
        notasRes?.success === false && "notas por indicador",
        instrumentosRes?.success === false && "instrumentos",
      ].filter(Boolean);
      setErrorHilo({ cursoId, motivo: fallidas.length ? `no se pudieron leer: ${fallidas.join(", ")}` : "" });
      const aspectos = (aspectosRes.data || []).sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0));
      const notas = Object.fromEntries((notasRes.data || []).map((nota) => [nota.notaId || `${nota.estudianteId}_${nota.aspectoId}`, nota]));
      // Base de cada nota leída de la nube (PR b)
      baseNubeRef.current = notasRes?.mode === "firebase"
        ? Object.fromEntries(Object.entries(notas).map(([id, n]) => [id, msDeFecha(n.actualizadoEn) || null]))
        : {};
      setRegistroAspectos(aspectos);
      setRegistroNotas(notas);
      // El registro anecdótico se muestra aparte (ficha del estudiante)
      // F7: sin retiradas ni copias del puente legacy
      setEvidenciasCurso(evidenciasVigentes((evidenciasRes.data || []).filter((e) => !esRegistroAnecdotico(e))));
      setInstrumentosCurso((instrumentosRes.data || []).filter(
        (ins) => String(ins.cursoId || ins.vinculacion?.cursoId || "") === String(cursoId)
      ));
      setHiloListo(cursoId);
    }).catch(() => {
      if (activo) {
        setErrorHilo({ cursoId, motivo: "no se pudieron leer las notas por indicador" });
        setRegistroAspectos([]);
        setRegistroNotas({});
        setEvidenciasCurso([]);
        setInstrumentosCurso([]);
      }
    });

    return () => {
      activo = false;
    };
  }, [cursoId]);

  // Al desmontar (App monta la página con key = curso: cambiar de curso la
  // desmonta), las notas por indicador pendientes del temporizador de 900 ms se
  // guardan ya. Solo con la lectura del registro y la de las notas del hilo «ok»,
  // y en el curso capturado al montar, nunca en el actual (2026-12-02).
  useEffect(() => {
    const cursoAlMontar = cursoId;
    return () => {
      const lote = notasPendientesParaGuardar(Object.values(notasPendientesRef.current), {
        cursoId: cursoAlMontar, lectura: lecturaRegistroRef.current, lecturaNotas: lecturaNotasHiloRef.current,
      });
      if (!lote.length) return;
      notasPendientesRef.current = {};
      Promise.all(lote.map((nota) => guardarRegistroNota(nota)))
        .catch((error) => console.error("[Registro] No se guardaron las notas por indicador pendientes al salir:", error));
    };
  }, [cursoId]);

  useEffect(() => {
    const pendientes = Object.values(notasPendientesRef.current);
    if (!pendientes.length) return undefined;
    // Sin lectura «ok» de las notas del hilo no se escribe: la edición se queda en
    // pantalla (con el aviso rojo del cálculo) y en pendientes, sin subir (2026-12-02)
    if (!escrituraNotasIndicadorPermitida(lecturaNotasHilo)) {
      setEstadoNotasAspectos(lecturaNotasHilo === "error" ? "sin_lectura" : "idle");
      return undefined;
    }

    setEstadoNotasAspectos("saving");
    const timer = setTimeout(async () => {
      const lote = Object.values(notasPendientesRef.current);
      notasPendientesRef.current = {};
      const uid = auth?.currentUser?.uid || "";
      try {
        // Sin conexión, setDoc no falla: se queda esperando. Con tiempo límite cuenta como fallo (R2, paso 3).
        const { bloqueadas } = await subirNotasIndicador(lote, { lecturaNotas: lecturaNotasHilo, guardar: guardarRegistroNota });
        if (bloqueadas) {
          lote.forEach((nota) => { notasPendientesRef.current[nota.notaId] = nota; });
          setEstadoNotasAspectos("sin_lectura");
          return;
        }
        lote.forEach((nota) => { quitarPendiente({ uid, tipo: "nota_indicador", id: nota.notaId }); refrescarBaseNube(baseNubeRef, nota); });
        setEstadoNotasAspectos("saved");
      } catch {
        lote.forEach((nota) => {
          notasPendientesRef.current[nota.notaId] = nota;
          // Pieza 1: queda apuntada con su dueño y se reintenta al entrar o al volver la conexión
          registrarPendiente({
            uid, tipo: "nota_indicador", id: nota.notaId, datos: nota, base: baseNubeRef.current[nota.notaId],
            descripcion: describirNotaPendiente(nota, nombresEstudiantesRef.current, subidaSesionRef.current.nombreCurso),
          });
        });
        setEstadoNotasAspectos("error");
      }
    }, 900);

    return () => clearTimeout(timer);
  }, [registroNotas, lecturaNotasHilo]);

  useEffect(() => {
    if (!cursoId || !registroCargadoRef.current || !cambioDocente || !puedeEscribirRegistro) return;

    const timer = setTimeout(() => {
      const version = versionRegistroRef.current;
      const payload = crearPayloadRegistro();
      guardarBorradorLocal();
      setEstadoNube({ estado: "guardando" });
      guardarRegistroCalificaciones({ ...payload, desdePagina: true })
        .then(({ mode }) => {
          if (mode === "firebase" && version === versionRegistroRef.current) registroSucioRef.current = false;
          setEstadoNube(mode === "firebase"
            ? { estado: "ok", hora: new Date().toLocaleTimeString("es-DO") }
            : { estado: "error", mensaje: "sin sesión o sin conexión" });
        })
        .catch((error) => {
          // El borrador local ya quedó protegido; el guardado remoto se reintenta con el siguiente cambio.
          // Sin detalle técnico al docente (como en E2): va a la consola.
          console.error("[Registro] Autoguardado en la nube falló:", error);
          setEstadoNube({ estado: "error", mensaje: "revisa la conexión" });
        });
    }, 700);
    // Pieza 2: hay un cambio que la nube aún no confirmó (lo sube «Cerrar sesión»)
    registroSucioRef.current = true;
    versionRegistroRef.current += 1;

    return () => clearTimeout(timer);
  }, [cursoId, registroCargadoRef, cambioDocente, puedeEscribirRegistro, crearPayloadRegistro, guardarBorradorLocal]);

  useEffect(() => {
    if (!cursoId || !registroCargadoRef.current || !cambioDocente) return;

    const flush = () => guardarBorradorLocal();
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);

    return () => {
      flush();
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [cursoId, registroCargadoRef, cambioDocente, guardarBorradorLocal]);

  // ─── Pieza 2: «Cerrar sesión» pide al Registro lo que tiene sin subir ───────
  useEffect(() => {
    nombresEstudiantesRef.current = Object.fromEntries(estudiantes.map((est) => [est.id, est.nombre || ""]));
  }, [estudiantes]);
  useEffect(() => {
    subidaSesionRef.current = {
      crearPayload: crearPayloadRegistro,
      puedeEscribirRegistro,
      nombreCurso: curso?.nombre || "este curso",
    };
  }, [crearPayloadRegistro, puedeEscribirRegistro, curso?.nombre]);
  // Solo la llama «Cerrar sesión» (pendientesSesion). registroSucioRef solo es true tras un
  // cambio del docente (lo marca el autoguardado, que ya exige cambioDocente): abrir no escribe.
  const subirPendientesDeSesion = useCallback(async () => {
    const uid = auth?.currentUser?.uid || "";
    const pendientes = Object.values(notasPendientesRef.current);
    if (pendientes.length) {
      const lote = notasPendientesParaGuardar(pendientes, {
        cursoId, lectura: lecturaRegistroRef.current, lecturaNotas: lecturaNotasHiloRef.current,
      });
      if (lote.length < pendientes.length) {
        throw new Error("no se pudieron leer las notas por indicador: no se suben para no pisar lo que hay en la nube");
      }
      // Por el mismo camino que el temporizador (lectura «ok» y tiempo límite), y sin pisar
      // una nota que la nube tenga más nueva (PR b): esa queda en conflicto y elige el docente.
      const subirUna = async (nota) => {
        try {
          await subirNotaSinPisar(nota, baseNubeRef.current[nota.notaId]);
          delete notasPendientesRef.current[nota.notaId];
          quitarPendiente({ uid, tipo: "nota_indicador", id: nota.notaId });
        } catch (error) {
          if (error?.code === "conflicto") {
            registrarPendiente({
              uid, tipo: "nota_indicador", id: nota.notaId, datos: nota, estado: "conflicto", conflicto: error.conflicto, base: baseNubeRef.current[nota.notaId],
              descripcion: describirNotaPendiente(nota, nombresEstudiantesRef.current, subidaSesionRef.current.nombreCurso),
            });
            delete notasPendientesRef.current[nota.notaId];
          }
          throw error;
        }
      };
      const { bloqueadas } = await subirNotasIndicador(lote, { lecturaNotas: lecturaNotasHiloRef.current, guardar: subirUna });
      if (bloqueadas) throw new Error("no se pudieron leer las notas por indicador: no se suben para no pisar lo que hay en la nube");
    }
    if (registroSucioRef.current) {
      if (!subidaSesionRef.current.puedeEscribirRegistro) {
        throw new Error("no se pudo leer el registro: no se sube para no pisar lo que hay en la nube");
      }
      const r = await conTiempoLimite(guardarRegistroCalificaciones({ ...subidaSesionRef.current.crearPayload(), desdePagina: true }));
      if (r?.mode !== "firebase") throw new Error("el registro no llegó a la nube");
      registroSucioRef.current = false;
    }
  }, [cursoId]);
  useEffect(() => {
    return registrarFuentePendientes(`registro:${cursoId}`, {
      describir: () => [
        ...Object.values(notasPendientesRef.current).map((nota) => describirNotaPendiente(nota, nombresEstudiantesRef.current, subidaSesionRef.current.nombreCurso)),
        ...(registroSucioRef.current ? [`Cambios del Registro de ${subidaSesionRef.current.nombreCurso} que la nube aún no confirmó`] : []),
      ],
      subir: subirPendientesDeSesion,
    });
  }, [cursoId, subirPendientesDeSesion]);

  const codigosComp = useMemo(() => {
    if (registroColumnas.agrupadas) return registroColumnas.columnas.map((col) => col.id);
    const desdeCompetencias = competencias.map((comp) => comp.id).filter(Boolean);
    return desdeCompetencias.length > 0
      ? desdeCompetencias
      : (COMP_CODIGOS[area] || ["CE-1","CE-2","CE-3","CE-4"]);
  }, [competencias, area, registroColumnas]);
  const cantidadCompetencias = codigosComp.length;
  const calendarioMesActivo = useMemo(
    () => crearCalendarioMes(mesActivo, anioEscolar),
    [mesActivo, anioEscolar]
  );

  const getNotasEstudiante = (id) => normalizarNotasCompetencias(notasVista[id], cantidadCompetencias);

  // Escribir en una celda de columna (bloque o competencia): va a todas las
  // competencias del bloque, sobre lo guardado con la C.F. calculada (registroVista).
  const actualizarNotaEstudiante = (estId, compIdx, periodoIdx, campo, valor) => {
    estudiantesModificadosRef.current.add(estId);
    marcarCambio();
    setNotasEstudiantes((prev) => ({
      ...prev,
      [estId]: editarCelda(notasGuardables[estId] || prev[estId], { registro: registroColumnas, columna: compIdx, periodo: periodoIdx, campo, valor }),
    }));
  };

  // Acepta el nuevo cálculo de una celda con ajuste manual («⚠️ Nuevo cálculo»)
  const aceptarCalculoCelda = (estId, compIdx, periodoIdx) => {
    estudiantesModificadosRef.current.add(estId);
    marcarCambio();
    setNotasEstudiantes((prev) => ({
      ...prev,
      [estId]: aceptarCalculo(notasGuardables[estId] || prev[estId], { registro: registroColumnas, columna: compIdx, periodo: periodoIdx }),
    }));
  };

  // Botón «Recalcular»: el docente pide poner la C.F. al día → se guarda.
  const recalcularCFDesdeIndicadores = () => {
    if (!calculoCF) return;
    Object.keys(notasGuardables).forEach((id) => estudiantesModificadosRef.current.add(id));
    marcarCambio();
    setNotasEstudiantes((prev) => ({ ...prev, ...notasGuardables }));
    setAvisoCF({ fecha: new Date().toLocaleTimeString("es-DO") });
  };

  const actualizarExtraEstudiante = (estId, campo, valor) => {
    estudiantesModificadosRef.current.add(estId);
    marcarCambio();
    setNotasEstudiantes((prev) => ({ ...prev, [estId]: { ...(notasGuardables[estId] || prev[estId] || {}), [campo]: valor } }));
  };

  useEffect(() => {
    if (!cursoId) return undefined;
    let vivo = true;
    obtenerResultadosCurso(cursoId, { sinCache: true })
      .then((lista) => { if (vivo) setResultadosCurso({ cursoId, lista: lista || [], error: "" }); })
      .catch((e) => { if (vivo) setResultadosCurso({ cursoId, lista: [], error: e?.message || "error de lectura" }); });
    return () => { vivo = false; };
  }, [cursoId]);

  const resumen = useMemo(() => {
    const asistenciaGeneral = promedio(
      asistencia.map((e) => {
        const todos = MESES_ESCOLAR.flatMap((m) => (e.meses?.[m] ?? crearMesVacio()).flat());
        const total    = todos.filter((x) => x !== "").length;
        const excusas  = todos.filter((x) => x === "E").length;
        const presentes = todos.filter((x) => x === "P").length + Math.floor(excusas / 2);
        return total > 0 ? Math.round((presentes / total) * 100) : null;
      }).filter((v) => v !== null)
    );

    const cfs = estudiantes.map((est) => {
      const notas = getNotasEstudiante(est.id);
      return calcularResumenEstudiante(notas).cf;
    }).filter((cf) => cf > 0);

    const promedioGrupo = cfs.length
      ? Math.round(cfs.reduce((a, b) => a + b, 0) / cfs.length)
      : 0;

    const aprobados      = cfs.filter((cf) => cf >= MINIMO_APROBATORIO).length;
    const enRiesgo       = cfs.filter((cf) => cf > 0 && cf < MINIMO_APROBATORIO).length;
    const conNotas       = cfs.length;

    return {
      asistenciaGeneral,
      promedioCompetencias: promedioGrupo,
      estadoGeneral: clasificarEstado(promedioGrupo),
      aprobados,
      enRiesgo,
      conNotas,
    };
    // Incluye cantidadCompetencias: getNotasEstudiante normaliza las notas a ese
    // número. Si cambia (p. ej. al cargar el currículo) sin cambiar las notas,
    // el resumen debe recalcularse para no quedar stale. Es un primitivo, no
    // provoca recálculos espurios. getNotasEstudiante se omite a propósito: es
    // una función recreada en cada render cuyas únicas dependencias reales
    // (notasEstudiantes, cantidadCompetencias) ya están listadas; incluirla
    // recalcularía el memo en cada render sin cambio de datos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asistencia, notasVista, estudiantes, cantidadCompetencias]);

  const actualizarAsistencia = (estudianteId, mes, semanaIdx, diaIdx, valor) => {
    marcarCambio();
    setAsistencia((prev) =>
      prev.map((est) => {
        if (est.id !== estudianteId) return est;
        const nuevosMeses = { ...est.meses };
        nuevosMeses[mes] = est.meses[mes].map((sem, si) =>
          si !== semanaIdx ? sem : sem.map((d, di) => (di !== diaIdx ? d : valor))
        );
        return { ...est, meses: nuevosMeses };
      })
    );
  };

  const actualizarObservacion = (estudianteId, texto) => {
    marcarCambio();
    setObservaciones((prev) => ({
      ...prev,
      [estudianteId]: texto,
    }));
  };

  const aspectosActivos = useMemo(
    () => registroAspectos.filter((aspecto) => (aspecto.estado || "activo") === "activo"),
    [registroAspectos]
  );

  const totalAspectosActivos = useMemo(
    () => aspectosActivos.reduce((total, aspecto) => total + (Number(aspecto.puntajeMaximo) || 0), 0),
    [aspectosActivos]
  );

  const mensajeDistribucionAspectos = useMemo(() => {
    if (totalAspectosActivos === 100) return { tipo: "ok", texto: "Distribución completa: 100 puntos" };
    if (totalAspectosActivos < 100) return { tipo: "warn", texto: `Faltan ${100 - totalAspectosActivos} puntos para completar 100` };
    return { tipo: "error", texto: "La suma de instrumentos supera los 100 puntos. Ajusta los valores." };
  }, [totalAspectosActivos]);

  // Regla 10 (hilo pedagógico): la ponderación REAL de los instrumentos de
  // cada período debe sumar 100. Solo se validan los que tienen ponderación
  // explícita (los esqueletos sin ponderar no generan ruido).
  const advertenciasPonderacion = useMemo(() => {
    const conPonderacion = instrumentosCurso.filter(
      (ins) => ins.ponderacion !== null && ins.ponderacion !== undefined && ins.ponderacion !== ""
    );
    if (!conPonderacion.length) return [];
    const porPeriodo = new Map();
    for (const ins of conPonderacion) {
      const clave = ins.periodo || "Sin período";
      if (!porPeriodo.has(clave)) porPeriodo.set(clave, []);
      porPeriodo.get(clave).push(ins);
    }
    return [...porPeriodo.entries()]
      .map(([per, lista]) => ({ periodo: per, ...validarPonderacion(lista) }))
      .filter((v) => !v.esCompleta);
  }, [instrumentosCurso]);

  const obtenerNotaAspecto = (estudianteId, aspectoId) =>
    registroNotas[`${estudianteId}_${aspectoId}`] || null;

  const calcularTotalInstrumental = (estudianteId) => {
    const notas = aspectosActivos.map((aspecto) => obtenerNotaAspecto(estudianteId, aspecto.aspectoId));
    const notasValidas = notas.filter((nota) => nota && nota.valorObtenido !== "" && nota.valorObtenido !== null && nota.valorObtenido !== undefined);
    const pendientes = aspectosActivos.length - notasValidas.length;
    const totalObtenido = dosDecimales(notasValidas.reduce((total, nota) => total + (Number(nota.valorObtenido) || 0), 0));
    const totalMaximo = aspectosActivos.reduce((total, aspecto) => total + (Number(aspecto.puntajeMaximo) || 0), 0);
    const porcentaje = totalMaximo > 0 ? Math.round((totalObtenido / totalMaximo) * 100) : 0;
    return { totalObtenido, totalMaximo, porcentaje, pendientes };
  };

  const actualizarNotaAspecto = (estudiante, aspecto, valor) => {
    const notaId = `${estudiante.id}_${aspecto.aspectoId}`;
    const previa = registroNotas[notaId] || {};
    const valorObtenido = valor === "" ? "" : Math.min(Number(aspecto.puntajeMaximo) || 0, Math.max(0, Number(valor) || 0));
    // Regla 12: escribir a mano es un AJUSTE MANUAL — la automatización lo
    // respetará (solo actualizará valorCalculado y marcará desactualizado).
    const nota = {
      ...previa,
      notaId,
      cursoId,
      estudianteId: estudiante.id,
      aspectoId: aspecto.aspectoId,
      instrumentoId: previa.instrumentoId || aspecto.instrumentoId || "",
      valorObtenido,
      puntajeMaximo: Number(aspecto.puntajeMaximo) || 0,
      porcentaje: valorObtenido === "" || !Number(aspecto.puntajeMaximo) ? null : Math.round((Number(valorObtenido) / Number(aspecto.puntajeMaximo)) * 100),
      observacion: previa.observacion || "",
      ajusteManual: valorObtenido !== "",
      motivoAjuste: previa.motivoAjuste || "Ajuste manual desde Mi Registro",
      desactualizado: false,
      origen: previa.origen || "manual",
      fechaActualizacion: new Date().toISOString(),
    };
    notasPendientesRef.current[notaId] = nota;
    setRegistroNotas((prev) => ({ ...prev, [notaId]: nota }));
  };

  const aceptarCalculoNota = async (estudiante, aspecto) => {
    const notaId = `${estudiante.id}_${aspecto.aspectoId}`;
    try {
      // Sin lectura «ok» de las notas del hilo no se escribe (misma regla que el guardado de 900 ms)
      const resultado = await aceptarCalculoConLectura(
        { cursoId, estudianteId: estudiante.id, aspectoId: aspecto.aspectoId },
        { lecturaNotas: lecturaNotasHilo, aceptar: aceptarCalculoAutomatico },
      );
      if (!resultado.aceptado) {
        setMensajeGuardado({ tipo: "error", texto: "🚫 No se pudieron leer las notas por indicador: el cálculo no se acepta para no pisar lo que hay en la nube. Recarga la página para intentarlo de nuevo." });
        return;
      }
      const { valorObtenido } = resultado;
      setRegistroNotas((prev) => ({
        ...prev,
        [notaId]: {
          ...prev[notaId],
          valorObtenido,
          ajusteManual: false,
          motivoAjuste: "",
          desactualizado: false,
          origen: "instrumento",
        },
      }));
      setMensajeGuardado({ tipo: "ok", texto: "Cálculo automático aceptado." });
    } catch {
      setMensajeGuardado({ tipo: "error", texto: "No se pudo aceptar el cálculo. Intenta de nuevo." });
    } finally {
      setTimeout(() => setMensajeGuardado(null), 3000);
    }
  };

  const actualizarAspecto = (aspectoId, campo, valor) => {
    const siguiente = registroAspectos.map((aspecto) => (
      aspecto.aspectoId !== aspectoId
        ? aspecto
        : {
            ...aspecto,
            [campo]: campo === "puntajeMaximo" || campo === "orden" ? Number(valor) || 0 : valor,
            modificadoManual: true,
            fechaActualizacion: new Date().toISOString(),
          }
    ));
    setRegistroAspectos(siguiente);
    const aspecto = siguiente.find((item) => item.aspectoId === aspectoId);
    if (aspecto) guardarRegistroAspecto(aspecto).catch(() => {});
  };

  const crearAspectoManual = () => {
    const aspectoId = `manual-${Date.now()}`;
    const aspecto = {
      aspectoId,
      cursoId,
      planificacionId: "",
      instrumentoId: "",
      nombre: "Nuevo aspecto manual",
      tipoInstrumento: "manual",
      puntajeMaximo: 10,
      origen: "manual",
      indicadores: [],
      estado: "activo",
      editable: true,
      modificadoManual: true,
      orden: registroAspectos.length + 1,
      fechaCreacion: new Date().toISOString(),
      fechaActualizacion: new Date().toISOString(),
    };
    setRegistroAspectos((prev) => [...prev, aspecto]);
    guardarRegistroAspecto(aspecto).catch(() => {});
  };

  const crearEvidenciaDesdeNota = (estudiante, aspecto) => {
    const nota = obtenerNotaAspecto(estudiante.id, aspecto.aspectoId);
    if (!nota || nota.valorObtenido === "" || nota.valorObtenido === null || nota.valorObtenido === undefined) {
      setMensajeGuardado({ tipo: "error", texto: "Primero registra una calificación para crear la evidencia." });
      setTimeout(() => setMensajeGuardado(null), 3500);
      return;
    }
    const evidencia = {
      evidenciaId: `${cursoId}_${estudiante.id}_${aspecto.aspectoId}`,
      estudianteId: estudiante.id,
      cursoId,
      planificacionId: aspecto.planificacionId || "",
      instrumentoId: aspecto.instrumentoId || "",
      aspectoId: aspecto.aspectoId,
      titulo: aspecto.nombre,
      descripcion: `${estudiante.nombre} obtuvo ${nota.valorObtenido}/${aspecto.puntajeMaximo} en ${aspecto.nombre}.`,
      tipo: "otro",
      fecha: new Date().toISOString(),
      periodo: aspecto.periodo || periodo || "",
      unidad: "",
      tema: aspecto.nombre,
      indicadores: aspecto.indicadores || [],
      competencia: aspecto.competencia || "",
      calificacion: nota.valorObtenido,
      puntajeMaximo: aspecto.puntajeMaximo,
      observacionDocente: nota.observacion || "",
      origen: aspecto.origen === "instrumento" ? "instrumento" : "manual",
    };
    guardarEvidenciaEstudiante(evidencia)
      .then(({ data }) => {
        setEvidenciasCurso((prev) => [data, ...prev.filter((item) => item.evidenciaId !== data.evidenciaId)]);
        setMensajeGuardado({ tipo: "ok", texto: "Evidencia creada en el banco anual del estudiante." });
      })
      .catch(() => setMensajeGuardado({ tipo: "error", texto: "No fue posible crear la evidencia." }))
      .finally(() => setTimeout(() => setMensajeGuardado(null), 3500));
  };

  const renderBold = (text) => {
    const parts = text.split(/\*\*(.+?)\*\*/g);
    return parts.map((part, i) => i % 2 === 1 ? <strong key={i}>{part}</strong> : part);
  };

  const sugerirApoyoIA = async () => {
    setIaTexto("");
    setIaError(null);
    setIaGenerando(true);

    // Construir lista de estudiantes en riesgo (solo ellos — no todos)
    const estudiantesEnRiesgo = estudiantes
      .map((est) => {
        const notas = getNotasEstudiante(est.id);
        const r = calcularResumenEstudiante(notas);
        if (r.cf <= 0) return null;

        const estAsist = asistencia.find((a) => a.id === est.id);
        let pctAsist = null;
        if (estAsist) {
          const todos = MESES_ESCOLAR.flatMap((m) => (estAsist.meses?.[m] ?? crearMesVacio()).flat());
          const total = todos.filter((x) => x !== "").length;
          const excusas = todos.filter((x) => x === "E").length;
          const presentes = todos.filter((x) => x === "P").length + Math.floor(excusas / 2);
          pctAsist = total > 0 ? Math.round((presentes / total) * 100) : null;
        }

        const competenciasDebiles = r.compAvgs
          .map((avg, ci) => avg > 0 && avg < MINIMO_APROBATORIO ? codigosComp[ci] || `C${ci + 1}` : null)
          .filter(Boolean);

        return {
          id: est.id,
          nombre: est.nombre,
          cf: r.cf,
          situacion: r.situacion,
          competenciasDebiles,
          asistencia: pctAsist,
          observacion: observaciones[est.id] || null,
        };
      })
      .filter((e) => e !== null && e.cf < MINIMO_APROBATORIO);

    const ctx = await buildAIContext("sugerir_apoyo", {
      estudiantesCurso: estudiantes.map((e) => ({ id: e.id, nombre: e.nombre })),
      area,
      grado: `${grado} ${seccion}`.trim(),
      docente,
      estudiantesEnRiesgo,
      promedioGrupo: resumen.promedioCompetencias > 0 ? resumen.promedioCompetencias : null,
      asistenciaGeneral: resumen.asistenciaGeneral > 0 ? resumen.asistenciaGeneral : null,
      codigosCompetencias: codigosComp,
    });

    let recibidoIa = "";
    AIService.generate({
      module: "registro-apoyo",
      prompt: ctx.prompt,
      system: ctx.system,
      maxTokens: ctx.recommendedMaxTokens,
      _contextMeta: ctx.meta,
      onChunk: (chunk) => {
        // Aviso de privacidad: la IA recibió seudónimos; los nombres se reponen aquí
        recibidoIa += chunk;
        setIaTexto(reponerNombres(recibidoIa, ctx.seudonimos));
        setTimeout(() => iaRef.current?.scrollTo({ top: iaRef.current.scrollHeight, behavior: "smooth" }), 50);
      },
      onFinish: () => {
        setIaGenerando(false);
        EventTracker.track(LEARNING_EVENTS.APOYO_GENERADO, {
          agentId:    AGENT_IDS.GENERADOR_REPORTES,
          area:       area       || null,
          asignatura: area       || null,
          grado:      grado      || null,
          tema:       null,
          metadata:   { estudiantesEnRiesgo: estudiantesEnRiesgo.length },
        });
      },
      onError: (err) => { setIaError(err); setIaGenerando(false); },
    });
  };

  const handleGuardar = async () => {
    // Sin lectura «ok» del registro, o mientras el cálculo carga, no se guarda
    // (el botón ya está desactivado)
    if (!puedeEscribirRegistro || estadoCF.estado === "cargando") return;
    setGuardando(true);
    setMensajeGuardado(null);
    let mensajeFinal = null;
    try {
      // E2b: sin conexión, getDoc/setDoc del registro pueden quedar pendientes; a los
      // ~10 s se libera el botón y cae en el catch con el mensaje de "no se guardó".
      const { mode } = await esperarOFallar(guardarRegistroCalificaciones({
        cursoId,
        area,
        grado,
        seccion,
        anioEscolar,
        nivel: "secundaria",
        notasEstudiantes: notasGuardables,
        asistencia,
        observaciones,
        evaluacionesInstrumentos,
        desdePagina: true,
      }), 10000, "el registro no se confirmó en la nube a tiempo");
      if (mode === "firebase") registroSucioRef.current = false;
      guardarBorradorLocal();
      // E2: el resumen del curso (promedios, asistencia) se actualiza siempre,
      // también en modo local, y no depende del expediente.
      if (curso && typeof onActualizarCurso === "function") {
        const estudiantesDetalle = estudiantes.map((est) => {
          const notas = getNotasEstudiante(est.id);
          const resumenEst = calcularResumenEstudiante(notas);
          const asistenciaEst = calcularAsistenciaAcumulada(asistencia.find((item) => item.id === est.id));
          return {
            ...est,
            promedio: resumenEst.cf > 0 ? resumenEst.cf : est.promedio ?? null,
            asistencia: asistenciaEst ?? est.asistencia ?? null,
            ultimaEvaluacion: new Date().toLocaleDateString("es-DO", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            }),
          };
        });
        const promediosValidos = estudiantesDetalle
          .map((est) => est.promedio)
          .filter((valor) => typeof valor === "number" && !Number.isNaN(valor));
        onActualizarCurso({
          ...curso,
          estudiantesDetalle,
          estudiantes: estudiantesDetalle.length,
          promedio: promediosValidos.length
            ? Math.round(promediosValidos.reduce((a, b) => a + b, 0) / promediosValidos.length)
            : curso.promedio,
        });
      }
      // E2: sin sesión el registro solo queda en este equipo; no decir "en la nube".
      if (mode !== "firebase") {
        setEstadoNube({ estado: "error", mensaje: "sin sesión en la nube" });
        mensajeFinal = { tipo: "error", texto: "⚠️ El registro se guardó solo en este equipo, no en la nube. Inicia sesión y pulsa «Guardar» de nuevo." };
        return;
      }
      setEstadoNube({ estado: "ok", hora: new Date().toLocaleTimeString("es-DO") });
      // E2: expediente con tiempo límite. Los pendientes vuelven a marcarse para
      // reintentar con el próximo «Guardar»; lo editado durante el guardado se conserva.
      const modificados = [...estudiantesModificadosRef.current];
      estudiantesModificadosRef.current = new Set();
      const expediente = await escribirExpedienteConLimite({
        // Sin cálculo «listo» el servicio no escribe nada y deja todos pendientes
        estadoCalculo: estadoCF.estado,
        estudiantes,
        // 497e1cc: el expediente recibe la vista por bloques (lo guardado sigue por competencia)
        notasEstudiantes: notasVista,
        asistencia,
        observaciones,
        cursoId,
        cursoNombre,
        area,
        grado,
        estudiantesModificados: modificados.length > 0 ? modificados : null,
      });
      expediente.pendientes.forEach((id) => estudiantesModificadosRef.current.add(id));
      mensajeFinal =
        expediente.estado === "omitido"
          ? { tipo: "error", texto: `⚠️ Registro guardado, pero el expediente no se actualizó: el cálculo desde los indicadores no está listo (${estadoCF.motivo || "cargando"}). Las notas automáticas no se tocaron.` }
          : expediente.estado === "ok"
          ? { tipo: "ok", texto: "✅ Registro guardado correctamente." }
          : expediente.estado === "sin_conexion"
            ? { tipo: "error", texto: "⚠️ Sin conexión: el expediente de los estudiantes no se ha actualizado. Pulsa «Guardar» cuando vuelva la conexión." }
            : { tipo: "error", texto: `⚠️ Registro guardado en la nube, pero no se actualizó el expediente de ${expediente.pendientes.length} estudiante(s). Pulsa «Guardar» de nuevo para reintentar.` };
    } catch (error) {
      // E2: el detalle técnico solo en consola; al docente, la acción.
      console.error("[Registro] No se guardó en la nube:", error);
      setEstadoNube({ estado: "error", mensaje: "revisa la conexión" });
      mensajeFinal = { tipo: "error", texto: "❌ No se guardó en la nube. Quedó en este equipo; revisa la conexión y pulsa «Guardar» de nuevo." };
    } finally {
      setGuardando(false);
      setMensajeGuardado(mensajeFinal);
      // E2: solo el éxito desaparece solo; los errores se quedan hasta cerrarlos.
      // La comparación evita que el temporizador de un guardado anterior borre un error nuevo.
      if (mensajeFinal?.tipo === "ok") {
        setTimeout(() => setMensajeGuardado((actual) => (actual === mensajeFinal ? null : actual)), 4000);
      }
    }
  };

  const evaluacionesConsolidadas = useMemo(() =>
    Object.values(evaluacionesInstrumentos || {}).map((evaluacion) => ({
      ...evaluacion,
      instrumentosLista: Object.values(evaluacion.instrumentos || {}),
      estudiantesLista: Object.values(evaluacion.estudiantes || {}),
    })), [evaluacionesInstrumentos]);

  const exportarExcel = () => {
    const rows = [];
    rows.push([`Registro de Calificaciones — ${area} — ${cursoNombre} — ${anioEscolar}`]);
    rows.push([`Docente: ${docente}`, "", `Centro: ${centro}`]);
    rows.push([]);
    const periodoLabels = codigosComp.flatMap((cod) =>
      ["P1","RP1","P2","RP2","P3","RP3","P4","RP4"].map((p) => `${cod}·${p}`)
    );
    rows.push(["N°", "Estudiante", ...periodoLabels, ...codigosComp.map((_, idx) => `PC${idx + 1}`), "C.F.","Situación"]);
    estudiantes.forEach((est, idx) => {
      const notas = getNotasEstudiante(est.id);
      const { compAvgs, cfExacto, situacion } = calcularResumenEstudiante(notas);
      const celdas = notas.competencias.flatMap((comp) =>
        comp.periodos.flatMap((per) => [mostrarPeriodo(per.p ?? ""), per.rp ?? ""])
      );
      rows.push([
        idx + 1, est.nombre, ...celdas,
        ...compAvgs.map((a) => (a > 0 ? mostrarDecimales(a) : "")),
        cfExacto > 0 ? mostrarDecimales(cfExacto, 2, { fijos: true }) : "",
        situacion === "—" ? "" : situacion,
      ]);
    });
    const csv = rows
      .map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Registro_${area}_${cursoNombre}_${anioEscolar}.csv`.replace(/\s+/g, "_");
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // F6 — Informe para coordinación (decisión 6, formato: tabla del curso en PDF).
  // Solo datos registrados; una fuente que falla sale «sin comprobar».
  // Sin elección del docente: el período en curso (año completo fuera del calendario cargado)
  const periodoInformeEfectivo = periodoInforme ?? (calendarioParaFecha(fechaLocalISO())
    ? String(periodoDeFecha(curso?.nivel || "", fechaLocalISO()) || "") : "");
  const exportarInformeCoordinacion = async () => {
    if (!curso?.id) { setMensajeGuardado({ tipo: "error", texto: "Selecciona un curso para preparar el informe." }); return; }
    // La ventana se abre antes de leer: si se abre después del await el navegador la bloquea
    const win = window.open("", "_blank");
    if (!win) { alert("Permite ventanas emergentes para exportar el PDF."); return; }
    win.document.write("<p style=\"font-family:system-ui\">Preparando el informe…</p>");
    const periodo = Number(periodoInformeEfectivo) || null;
    const fuentes = {
      actividades: obtenerActividadesPorCurso(cursoId),
      resultados: obtenerResultadosCurso(cursoId, { sinCache: true }),
      asistencia: obtenerAsistenciaCurso(cursoId, { estricto: true }),
      // Se releen (no el estado de la página, que vacía los errores): mismo Registro que en pantalla
      registro: Promise.all([obtenerRegistroAspectos(cursoId), obtenerRegistroNotas(cursoId)]).then(([a, n]) => {
        if (a.success === false || n.success === false) throw new Error("No se pudo leer el Registro por indicador");
        return { aspectos: a.data || [], notas: n.data || [] };
      }),
      // Por período el promedio por indicador sale de los resultados (registroNotas no tiene fecha)
      ...(periodo ? {
        instrumentos: obtenerInstrumentosFirestore().then((r) => {
          if (r.success === false) throw new Error("No se pudieron leer los instrumentos");
          return (r.data || []).filter((ins) => String(ins.cursoId || ins.vinculacion?.cursoId || "") === String(cursoId));
        }),
      } : {}),
    };
    const res = await Promise.allSettled(Object.values(fuentes));
    const datos = {}, errores = {};
    Object.keys(fuentes).forEach((clave, i) => {
      if (res[i].status === "fulfilled") datos[clave] = res[i].value || [];
      else { datos[clave] = []; errores[clave] = res[i].reason?.message || "error de lectura"; }
    });
    const { registro, ...resto } = datos;
    let informe;
    try {
      informe = construirInformeCurso({
        cursoNombre, asignatura: area, ...resto,
        // Con sus ids legados, como la ficha: los resultados viejos (p. ej. «est-1») también cuentan
        estudiantes: estudiantes.map((est, i) => ({ ...est, idsLegado: idsLegadoEstudiante(est, i, { cursoId }), legadoAmbiguo: idsAmbiguosEstudiante(est, i) })),
        aspectos: registro.aspectos || [], notas: registro.notas || [], hoy: fechaLocalISO(), errores,
        periodo, nivel: curso?.nivel || "",
      });
    } catch (e) {
      win.document.open();
      win.document.write(`<p style="font-family:system-ui;color:#b91c1c">${escHtml(e.message)}</p>`);
      win.document.close();
      return;
    }
    win.document.open();
    win.document.write(htmlInformeCurso(informe));
    win.document.close();
  };

  const exportarPDF = () => {
    const compHeaders = codigosComp
      .map((cod, ci) => {
        const desc = registroColumnas.columnas[ci]?.codigos.map((c) => c.nombre).join(" ") || COMP_DESCRIPCIONES[cod] || cod
        const descCorta = desc.length > 80 ? desc.slice(0, 78) + "…" : desc
        return `<th colspan="8" class="comp-h c${ci + 1}-h">
          <div class="comp-cod">${cod}</div>
          <div class="comp-desc">${descCorta}</div>
        </th>`
      })
      .join("");
    const subHeaders = codigosComp
      .flatMap(() => ["P1","RP1","P2","RP2","P3","RP3","P4","RP4"].map((p) =>
        `<th class="tc ${p.startsWith("R") ? "rp" : "p"}">${p}</th>`
      ))
      .join("");
    const bodyHTML = estudiantes.map((est, idx) => {
      const notas = getNotasEstudiante(est.id);
      const { compAvgs, cfExacto, cf, situacion } = calcularResumenEstudiante(notas);
      const celdas = notas.competencias.flatMap((comp, ci) =>
        comp.periodos.flatMap((per) => {
          const pVal = Number(per.p) || 0;
          return [
            `<td class="tc c${ci + 1}">${mostrarPeriodo(per.p)}</td>`,
            `<td class="tc rp-cell c${ci + 1}">${pVal >= MINIMO_APROBATORIO ? "✓" : (per.rp || "")}</td>`,
          ];
        })
      ).join("");
      const avgCells = compAvgs
        .map((a, ci) => `<td class="tc p${ci + 1}avg">${a > 0 ? mostrarDecimales(a) : "—"}</td>`)
        .join("");
      const cfHTML = cfExacto > 0
        ? `<span class="cf-d">${mostrarDecimales(cfExacto, 2, { fijos: true })}</span><span class="cf-e ${cf >= MINIMO_APROBATORIO ? "ok" : "risk"}">${cf}</span>`
        : "—";
      const est2 = situacion === "—" ? "" : situacion;
      const eClass = situacion === "Aprobado" ? "ok" : situacion === "—" ? "" : "risk";
      return `<tr>
        <td class="tc num">${idx + 1}</td>
        <td class="tnombre">${est.nombre}</td>
        ${celdas}${avgCells}
        <td class="tc cf-cell">${cfHTML}</td>
        <td class="tc estado ${eClass}">${est2}</td>
      </tr>`;
    }).join("");

    const css = `
      *{box-sizing:border-box}
      body{font-family:Arial,sans-serif;font-size:8.5px;margin:12px;color:#111}
      h1{font-size:13px;margin:0 0 2px;color:#1d4ed8;font-weight:900}
      h2{font-size:10px;margin:0 0 2px;color:#374151;font-weight:400}
      .meta{display:flex;gap:18px;margin:5px 0 8px;font-size:8.5px;color:#64748b;flex-wrap:wrap}
      .asignatura-badge{display:inline-block;background:#1d4ed8;color:#fff;border-radius:4px;padding:2px 8px;font-size:9px;font-weight:700;margin-bottom:6px}
      table{border-collapse:collapse;width:100%}
      th,td{border:1px solid #9ca3af;padding:2px 3px}
      th{background:#1d4ed8;color:#fff;font-size:7.5px;text-align:center;vertical-align:middle}
      .comp-h{vertical-align:top;padding:4px 3px}
      .comp-cod{font-size:9px;font-weight:900;margin-bottom:2px}
      .comp-desc{font-size:6.5px;font-weight:400;line-height:1.3;text-align:left;opacity:.92}
      .c1-h{background:#1d4ed8}.c2-h{background:#7c3aed}
      .c3-h{background:#059669}.c4-h{background:#d97706}
      .c5-h{background:#b91c1c}.c6-h{background:#0891b2}.c7-h{background:#92400e}
      .tc{text-align:center}
      .tnombre{min-width:110px;font-weight:600;font-size:8px}
      .num{width:20px;text-align:center}
      .rp-cell{background:#fefce8}
      .p{background:#eff6ff}.rp{background:#fef9c3}
      .p1avg{color:#1d4ed8;font-weight:700}.p2avg{color:#7c3aed;font-weight:700}
      .p3avg{color:#059669;font-weight:700}.p4avg{color:#d97706;font-weight:700}
      .p5avg{color:#b91c1c;font-weight:700}.p6avg{color:#0891b2;font-weight:700}.p7avg{color:#92400e;font-weight:700}
      .cf-cell{background:#e0f2fe;text-align:center}
      .cf-d{display:block;font-size:6.5px;color:#64748b}
      .cf-e{display:block;font-size:10px;font-weight:900}
      .ok{color:#15803d}.risk{color:#be123c}
      .estado.ok{background:#dcfce7;font-weight:700}
      .estado.risk{background:#fee2e2;font-weight:700}
      @page{size:landscape;margin:10mm}
      @media print{body{margin:0}}
    `;

    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
      <title>Registro · ${area} · ${cursoNombre}</title>
      <style>${css}</style></head><body>
      <div class="asignatura-badge">${area.toUpperCase()}</div>
      <h1>Registro de Calificaciones — ${grado} ${seccion}</h1>
      <h2>${centro}</h2>
      <div class="meta">
        <span><b>Asignatura:</b> ${area}</span>
        <span><b>Grado / Sección:</b> ${grado} ${seccion}</span>
        <span><b>Docente:</b> ${docente}</span>
        <span><b>Año escolar:</b> ${anioEscolar}</span>
        <span><b>Generado:</b> ${new Date().toLocaleDateString('es-DO',{day:'2-digit',month:'long',year:'numeric'})}</span>
      </div>
      <table><thead>
        <tr>
          <th rowspan="3" style="min-width:20px">N°</th>
          <th rowspan="3" style="min-width:120px">ESTUDIANTE</th>
          ${compHeaders}
          <th colspan="${codigosComp.length}" style="background:#0369a1">PROMEDIOS</th>
          <th rowspan="3" style="background:#0369a1">C.F.</th>
          <th rowspan="3" style="background:#374151">SITUACIÓN</th>
        </tr>
        <tr>${subHeaders}
          ${codigosComp.map((_, idx) => `<th class="tc p${idx + 1}avg">PC${idx + 1}</th>`).join("")}
        </tr>
        <tr>
          ${codigosComp.flatMap(() => ["P1","RP1","P2","RP2","P3","RP3","P4","RP4"]
            .map(p => `<th class="tc ${p.startsWith("R") ? "rp" : "p"}" style="font-size:7px">${p}</th>`)
          ).join("")}
          ${codigosComp.map(() => `<th style="font-size:6px;background:#0369a1"> </th>`).join("")}
        </tr>
      </thead><tbody>${bodyHTML}</tbody></table>
      <script>window.onload=()=>window.print()</script>
      </body></html>`;

    const win = window.open("", "_blank");
    if (!win) { alert("Permite ventanas emergentes para exportar el PDF."); return; }
    win.document.write(html);
    win.document.close();
  };

  return (
    <div className="registro-page">
      {cursoAutomatico && (
        <div style={{ background: "#FEF3C7", borderLeft: "4px solid #D97706", padding: "10px 16px", fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}>
          <span>⚠️</span>
          <span>Estás registrando en <strong>{cursoNombre}</strong> (primer curso). Para cambiar de curso, selecciónalo desde la sección <strong>Cursos</strong>.</span>
        </div>
      )}
      <section className="registro-hero">
        <div className="registro-hero-copy">
          <p className="registro-kicker">📋 Trabajando en este curso</p>
          <h1>Registro de {cursoNombre}</h1>
          <p className="registro-subtitle">
            {area} · {grado} {seccion} · {anioEscolar}
          </p>

          <div className="registro-hero-meta">
            <span>🏫 {centro}</span>
            <span>👤 {docente}</span>
            <span>📅 {mes} · Período {periodo}</span>
          </div>

          <div className="registro-hero-actions">
            <button type="button" className="rh-btn-secondary" onClick={onVolver}>← Volver</button>
            {(() => {
              const boton = estadoBotonGuardar({ lectura: lecturaRegistro, cursoId, estadoCalculo: estadoCF.estado, guardando });
              return (
                <button type="button" className="rh-btn-primary" onClick={handleGuardar} disabled={boton.desactivado}>
                  {boton.texto}
                </button>
              );
            })()}
            <button type="button" className="rh-btn-primary" onClick={exportarPDF}>📥 PDF</button>
            <button type="button" className="rh-btn-primary" onClick={exportarExcel}>📊 Excel</button>
            <select
              aria-label="Período del informe para coordinación"
              value={periodoInformeEfectivo}
              onChange={(e) => setPeriodoInforme(e.target.value)}
            >
              <option value="">Año completo</option>
              {[1, 2, 3, 4].map((n) => <option key={n} value={String(n)}>P{n}</option>)}
            </select>
            <button type="button" className="rh-btn-primary" onClick={exportarInformeCoordinacion}>📋 Informe para coordinación</button>
            <button type="button" className="rh-btn-ghost" onClick={() => window.print()}>🖨 Imprimir</button>
          </div>
          {/* Lectura del registro: sin «ok» no se guarda nada */}
          {lecturaNube.estado === "cargando" && (
            <div role="status" style={{ marginTop: 8, fontSize: 12, fontWeight: 700, color: "rgba(255,255,255,.85)" }}>
              ⏳ Leyendo el registro de la nube… «Guardar» se activa cuando termine.
            </div>
          )}
          {lecturaNube.estado === "error" && (
            <div role="alert" style={{ marginTop: 8, fontSize: 12, fontWeight: 700, color: "#fecaca" }}>
              ⚠️ No se pudo leer el registro de la nube; no se guarda para no borrar lo que hay en la nube. Recarga la página para intentarlo de nuevo.
            </div>
          )}
          {/* Estado del cálculo desde los indicadores: visible mientras no está listo */}
          {lecturaNube.estado === "ok" && estadoCF.estado === "cargando" && (
            <div role="status" style={{ marginTop: 8, fontSize: 12, fontWeight: 700, color: "rgba(255,255,255,.85)" }}>
              ⏳ Calculando las notas desde los indicadores… «Guardar» se activa cuando termine.
            </div>
          )}
          {estadoCF.estado === "error" && (
            <div role="alert" style={{ marginTop: 8, fontSize: 12, fontWeight: 700, color: "#fecaca" }}>
              ⚠️ No se pudo calcular desde los indicadores ({estadoCF.motivo}). Al guardar, las notas automáticas no se tocan y el expediente no se actualiza.
            </div>
          )}
          {estadoNube && (
            <div role={estadoNube.estado === "error" ? "alert" : "status"} style={{
              marginTop: 8, fontSize: 12, fontWeight: 700,
              color: estadoNube.estado === "error" ? "#fecaca" : "rgba(255,255,255,.85)",
            }}>
              {estadoNube.estado === "guardando" && "☁️ Guardando en la nube…"}
              {estadoNube.estado === "ok" && `☁️ Guardado en la nube a las ${estadoNube.hora}`}
              {estadoNube.estado === "error" && `⚠️ No se guardó en la nube (${estadoNube.mensaje}); quedó solo en este equipo.`}
            </div>
          )}
          {mensajeGuardado && (
            <div className={`registro-msg-guardado ${mensajeGuardado.tipo}`}>
              {mensajeGuardado.texto}
              {mensajeGuardado.tipo === "error" && (
                <button type="button" className="registro-msg-cerrar" aria-label="Cerrar aviso"
                  onClick={() => setMensajeGuardado(null)}>×</button>
              )}
            </div>
          )}
        </div>

        <div className="registro-hero-kpis">
          <article className="registro-kpi-card">
            <span className="registro-kpi-icon" aria-hidden="true">📅</span>
            <strong>{resumen.asistenciaGeneral}%</strong>
            <small>Asistencia general</small>
          </article>
          <article className="registro-kpi-card">
            <span className="registro-kpi-icon" aria-hidden="true">📊</span>
            <strong>{resumen.promedioCompetencias}%</strong>
            <small>Promedio competencias</small>
          </article>
          <article className={`registro-kpi-card ${resumen.estadoGeneral === "Aprobado" ? "kpi-ok" : resumen.estadoGeneral === "En recuperación" ? "kpi-warn" : "kpi-risk"}`}>
            <span className="registro-kpi-icon" aria-hidden="true">
              {resumen.estadoGeneral === "Aprobado" ? "✅" : resumen.estadoGeneral === "En recuperación" ? "⚠️" : "🚨"}
            </span>
            <strong>{resumen.estadoGeneral}</strong>
            <small>Estado del grupo</small>
          </article>
          <article className="registro-kpi-card">
            <span className="registro-kpi-icon" aria-hidden="true">🗓</span>
            <strong>{periodoActivo.replace("Periodo ", "P")}</strong>
            <small>Período activo</small>
          </article>
        </div>
      </section>

      <AvisoListaEstudiantes mensaje={revisarListaEstudiantes({ ...curso, estudiantesDetalle: estudiantes }).mensaje} />

      {/* Plan de otro grado atado a este curso: sus notas no llegan a la C.F. (misma regla que Modo Aula) */}
      {(avisosGrado.lista.length > 0 || avisosGrado.error) && (
        <div role="alert" style={{ margin: "0 0 12px", padding: "14px 18px", background: "#fef2f2", border: "2px solid #dc2626", borderRadius: 12, color: "#991b1b", fontSize: 14, fontWeight: 800, display: "grid", gap: 6 }}>
          {avisosGrado.lista.map((texto) => <span key={texto}>⛔ {texto}</span>)}
          {avisosGrado.error && <span>⚠️ No se pudo comprobar el grado de las planificaciones de este curso ({avisosGrado.error}).</span>}
        </div>
      )}

      {/* ETAPA C — recordatorio de entrega de Reportes de Evaluación (afiche
          oficial MINERD): visible solo en la ventana previa a la fecha */}
      {(() => {
        const entrega = proximaEntregaReportes(curso?.nivel || grado || "", fechaRD());
        if (!entrega || entrega.diasRestantes > 21) return null;
        const fechaTxt = new Date(`${entrega.fecha}T12:00:00`).toLocaleDateString("es-DO", { weekday: "long", day: "numeric", month: "long" });
        const urgente = entrega.diasRestantes <= 5;
        return (
          <div style={{
            margin: "0 0 12px", padding: "10px 16px", borderRadius: 10,
            background: urgente ? "#fef2f2" : "#eff6ff",
            border: `1px solid ${urgente ? "#fecaca" : "#bfdbfe"}`,
            fontSize: 13, fontWeight: 700, color: urgente ? "#b91c1c" : "#1e40af",
          }}>
            📋 Entrega de Reportes de Evaluación {entrega.periodo} ({entrega.nivel}): {fechaTxt}
            {" — "}{entrega.diasRestantes === 0 ? "¡es HOY!" : `falta${entrega.diasRestantes === 1 ? "" : "n"} ${entrega.diasRestantes} día${entrega.diasRestantes === 1 ? "" : "s"}`}
          </div>
        );
      })()}

      <section className="registro-tabs">
        {["Asistencia", "Competencias", "Indicadores", "Aspectos", "Instrumentos", "Evaluaciones", "Calificaciones", "Resumen"].map((tab) => (
          <button
            key={tab}
            type="button"
            className={tabActiva === tab ? "active" : ""}
            onClick={() => setTabActiva(tab)}
          >
            {tab}
          </button>
        ))}
      </section>

      {/* Etapa 1 — «ver la nota por dentro»: desglose de la casilla pulsada (solo lectura) */}
      {celdaDesglose && (
        <div role="dialog" aria-modal="true" aria-label="De dónde sale esta nota"
          onClick={(e) => { if (e.target === e.currentTarget) setCeldaDesglose(null); }}
          style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 1000, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 12px", overflowY: "auto" }}>
          <div style={{ background: "#f8fafc", borderRadius: 14, maxWidth: 760, width: "100%", padding: 16, boxShadow: "0 20px 50px rgba(15,23,42,.3)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 900, color: "#4338ca", textTransform: "uppercase" }}>De dónde sale esta nota</div>
                <h3 style={{ margin: "2px 0 0", fontSize: 18, color: "#0f172a" }}>{celdaDesglose.nombre}</h3>
              </div>
              <button type="button" className="mini-btn" onClick={() => setCeldaDesglose(null)} aria-label="Cerrar">×</button>
            </div>
            <DesgloseNota desglose={desgloseCelda({
              lectura: lecturaNube,
              estadoCalculo: estadoCF,
              detalle: calculoCF?.detalles?.[celdaDesglose.estId] || null,
              notasPorCompetencia: notasGuardables[celdaDesglose.estId] || null,
              registro: registroColumnas,
              columna: celdaDesglose.columna,
              periodo: celdaDesglose.periodo,
              competencias,
              aspectos: registroAspectos,
              instrumentos: instrumentosCurso,
              planes: planesDesglose,
            })} />
          </div>
        </div>
      )}

      {/* F7 — de dónde sale la C.F.: notas por indicador → competencia de la malla × período */}
      {(tabActiva === "Resumen" || tabActiva === "Calificaciones") && (() => {
        const desactualizadas = Object.values(notasVista).reduce((n, notas) => n + (notas?.competencias || [])
          .reduce((m, comp) => m + (comp?.periodos || []).filter((per) => per?.desactualizado).length, 0), 0);
        const caja = { margin: "0 0 12px", padding: "10px 16px", borderRadius: 10, fontSize: 13 };
        if (mallaCompetencias.estado === "cargando") return null;
        if (mallaCompetencias.estado !== "ok") {
          return (
            <div role="alert" style={{ ...caja, background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontWeight: 700 }}>
              ⚠️ Sin malla oficial para este curso ({mallaCompetencias.fuente}): la C.F. no se calcula desde las notas por indicador. Las columnas son las de la tabla de respaldo.
            </div>
          );
        }
        return (
          <div style={{ ...caja, background: "#f5f3ff", border: "1px solid #ddd6fe", color: "#4c1d95" }}>
            <strong>C.F. desde las notas por indicador</strong> · columnas = {registroColumnas.agrupadas ? "bloques de competencias del registro oficial" : "competencias de la malla"} ({mallaCompetencias.fuente}); cada nota va al período por la fecha en que se evaluó. Lo que escribiste a mano no se cambia: si el cálculo da otro número verás «⚠️» en la celda.
            {registroColumnas.motivo && <div style={{ fontWeight: 700, color: "#b91c1c" }}>Las competencias no se pudieron unir en los bloques del registro: {registroColumnas.motivo}.</div>}
            {resultadosCurso.error && <div style={{ color: "#b91c1c", fontWeight: 700 }}>No se pudieron leer los resultados ({resultadosCurso.error}): la C.F. no se recalculó.</div>}
            {desactualizadas > 0 && <div style={{ fontWeight: 700, color: "#b45309" }}>{desactualizadas} celda{desactualizadas === 1 ? "" : "s"} con nota a mano distinta del cálculo.</div>}
            {calculoCF?.sinCompetencia?.length > 0 && <div style={{ fontWeight: 700, color: "#b91c1c" }}>Indicadores que no están en la malla (no cuentan): {calculoCF.sinCompetencia.join(", ")}.</div>}
            {calculoCF?.sinPeriodo > 0 && <div style={{ fontWeight: 700, color: "#b91c1c" }}>{calculoCF.sinPeriodo} resultado{calculoCF.sinPeriodo === 1 ? "" : "s"} sin fecha dentro del calendario escolar (no cuentan).</div>}
            <div style={{ marginTop: 6 }}>
              <button type="button" className="mini-btn" onClick={recalcularCFDesdeIndicadores} disabled={!calculoCF}>
                Recalcular desde los indicadores
              </button>
              {avisoCF && <span style={{ marginLeft: 8, color: "#6b7280" }}>Calculado a las {avisoCF.fecha}</span>}
            </div>
          </div>
        );
      })()}

      {tabActiva === "Resumen" && (
        <section className="registro-panel">
          {/* ── Estadísticas del grupo ── */}
          <div className="rs-stats-row">
            <div className="rs-stat-card rs-stat-ok">
              <strong>{resumen.aprobados}</strong>
              <span>Aprobados</span>
            </div>
            <div className="rs-stat-card rs-stat-risk">
              <strong>{resumen.enRiesgo}</strong>
              <span>En riesgo / No aprobados</span>
            </div>
            <div className="rs-stat-card">
              <strong>{resumen.promedioCompetencias > 0 ? resumen.promedioCompetencias : "—"}</strong>
              <span>Promedio del grupo</span>
            </div>
            <div className="rs-stat-card">
              <strong>{resumen.asistenciaGeneral}%</strong>
              <span>Asistencia general</span>
            </div>
            <div className="rs-stat-card">
              <strong>{resumen.conNotas} / {estudiantes.length}</strong>
              <span>Con calificaciones</span>
            </div>
          </div>

          {/* ── Asistente IA ── */}
          <div className="rs-ia-bar">
            <button
              type="button"
              className="rh-btn-primary rs-ia-btn"
              onClick={sugerirApoyoIA}
              disabled={iaGenerando}
            >
              {iaGenerando ? "⏳ Analizando..." : "🤖 Sugerir apoyo (IA)"}
            </button>
            <AvisoSeudonimos />
            {(iaTexto || iaError) && !iaGenerando && (
              <button
                type="button"
                className="rh-btn-secondary"
                onClick={() => { setIaTexto(""); setIaError(null); }}
              >
                Limpiar análisis
              </button>
            )}
          </div>

          {iaError && (
            <div className="rs-ia-error">⚠️ {iaError}</div>
          )}

          {(iaTexto || iaGenerando) && (
            <div className="rs-ia-panel" ref={iaRef}>
              <div className="rs-ia-header">
                <span>🤖 Diagnóstico pedagógico IA</span>
                {iaGenerando && <span className="rs-ia-spinner">Generando análisis...</span>}
              </div>
              <div className="rs-ia-content">
                {iaTexto.split("\n").map((line, i) => {
                  if (line.startsWith("## ")) {
                    return <h3 key={i} className="rs-ia-h3">{line.slice(3)}</h3>;
                  }
                  if (line.startsWith("### ")) {
                    return <h4 key={i} className="rs-ia-h4">{line.slice(4)}</h4>;
                  }
                  if (line.startsWith("- ") || line.startsWith("* ")) {
                    return (
                      <li key={i} className="rs-ia-li">
                        {renderBold(line.slice(2))}
                      </li>
                    );
                  }
                  if (line.trim() === "") {
                    return <br key={i} />;
                  }
                  return <p key={i} className="rs-ia-p">{renderBold(line)}</p>;
                })}
                {iaGenerando && <span className="rs-ia-cursor">▋</span>}
              </div>
            </div>
          )}

          {/* ── Tabla resumen por estudiante ── */}
          <div className="registro-section-head" style={{ marginTop: "24px" }}>
            <h2>Resumen por estudiante</h2>
            <p>C.F. calculada a partir de las notas ingresadas en la pestaña Calificaciones.</p>
          </div>
          <div className="registro-table-scroll">
            <table className="registro-table rs-tabla-resumen">
              <thead>
                <tr>
                  <th className="sticky-col">N.º</th>
                  <th className="sticky-name">Estudiante</th>
                  {onAbrirPerfil && <th style={{ width: 36 }} />}
                  {codigosComp.map((_, ci) => <th key={`res-pc-${ci}`}>PC{ci + 1}</th>)}
                  <th>C.F.</th>
                  <th>Situación</th>
                  <th>Observación</th>
                </tr>
              </thead>
              <tbody>
                {estudiantes.map((est, idx) => {
                  const notas = getNotasEstudiante(est.id);
                  const r = calcularResumenEstudiante(notas);
                  const estadoKey = r.situacion.toLowerCase().replace(/\s/g, "-");
                  return (
                    <tr key={est.id}>
                      <td className="sticky-col">{idx + 1}</td>
                      <td className="sticky-name">{est.nombre}</td>
                      {onAbrirPerfil && (
                        <td style={{ padding: "0 4px", textAlign: "center" }}>
                          <button
                            type="button"
                            title="Ver expediente del estudiante"
                            onClick={() => onAbrirPerfil({ ...est, cursoNombre, cursoId })}
                            style={{ background: "none", border: "none", cursor: "pointer", fontSize: 16, lineHeight: 1, padding: 2, opacity: 0.7 }}
                          >
                            👤
                          </button>
                        </td>
                      )}
                      {r.compAvgs.map((avg, ci) => (
                        <td key={ci} className={avg >= MINIMO_APROBATORIO ? "rs-nota-ok" : avg > 0 ? "rs-nota-risk" : ""}>
                          {avg > 0 ? mostrarDecimales(avg) : "—"}
                        </td>
                      ))}
                      <td className="rs-cf-cell">
                        {r.cfExacto > 0 ? (
                          <span className="rg-cf-formula">
                            <span className="rg-cf-decimal">{mostrarDecimales(r.cfExacto, 2, { fijos: true })}</span>
                            <span className={`rg-cf-entero ${r.cf >= MINIMO_APROBATORIO ? "nota-ok" : "nota-riesgo"}`}>{r.cf}</span>
                          </span>
                        ) : "—"}
                      </td>
                      <td className={`rs-situacion rs-estado-${estadoKey}`}>{r.situacion}</td>
                      <td>
                        <input
                          type="text"
                          className="rs-obs-input"
                          placeholder="Observación..."
                          value={observaciones[est.id] || ""}
                          onChange={(e) => actualizarObservacion(est.id, e.target.value)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tabActiva === "Asistencia" && (
        <section className="registro-panel">
          {/* ── Selector de mes ── */}
          <div className="asist-meses-tabs">
            {MESES_ESCOLAR.map((mes) => {
              const calendarioMes = crearCalendarioMes(mes, anioEscolar);
              const totals = asistencia.map((e) =>
                calcAsistenciaMes(e.meses?.[mes] ?? crearMesVacio(), calendarioMes)
              );
              const hayDatos = totals.some((t) => t.total > 0);
              return (
                <button
                  key={mes}
                  type="button"
                  className={`asist-mes-btn${mesActivo === mes ? " active" : ""}${hayDatos ? " con-datos" : ""}`}
                  onClick={() => setMesActivo(mes)}
                >
                  {mes}
                </button>
              );
            })}
          </div>

          {/* ── Tabla del mes activo ── */}
          <div className="registro-table-scroll">
            <table className="registro-table asistencia-table asist-mes-tabla">
              <thead>
                <tr>
                  <th rowSpan={2} className="sticky-col">N.º</th>
                  <th rowSpan={2} className="sticky-name">Alumno/a</th>
                  {Array.from({ length: SEMANAS_ASISTENCIA }, (_, si) => (
                    <th key={si} colSpan={5} className={`semana semana-${si + 1}`}>
                      Semana {si + 1}
                    </th>
                  ))}
                  <th rowSpan={2} className="asist-th-total">TOTAL</th>
                  <th rowSpan={2} className="asist-th-pct">%</th>
                </tr>
                <tr>
                  {Array.from({ length: SEMANAS_ASISTENCIA }, (_, si) =>
                    DIAS.map((dia, di) => {
                      const diaMes = calendarioMesActivo[si]?.[di] || null;
                      return (
                        <th
                          key={`${si}-${dia}`}
                          className={`dia-header semana-${si + 1}${diaMes ? "" : " fuera-mes"}`}
                        >
                          <span>{dia}</span>
                          <small>{diaMes || ""}</small>
                        </th>
                      );
                    })
                  )}
                </tr>
              </thead>
              <tbody>
                {asistencia.map((est, idx) => {
                  const semanas = normalizarSemanasAsistencia(est.meses?.[mesActivo] ?? crearMesVacio());
                  const { presentes, total, pct } = calcAsistenciaMes(semanas, calendarioMesActivo);
                  return (
                    <tr key={est.id}>
                      <td className="sticky-col">{idx + 1}</td>
                      <td className="sticky-name">{est.nombre}</td>
                      {semanas.map((sem, si) =>
                        sem.map((val, di) => {
                          const diaMes = calendarioMesActivo[si]?.[di] || null;
                          return (
                            <td
                              key={`${est.id}-${si}-${di}`}
                              className={`asist-celda semana-${si + 1}${diaMes ? "" : " fuera-mes"}`}
                            >
                              <select
                                className={`asistencia-select ${badgeClase(diaMes ? val : "")}`}
                                value={diaMes ? val : ""}
                                disabled={!diaMes}
                                onChange={(e) => actualizarAsistencia(est.id, mesActivo, si, di, e.target.value)}
                              >
                                {ESTADOS_ASISTENCIA.map((s) => (
                                  <option key={s} value={s}>{s}</option>
                                ))}
                              </select>
                            </td>
                          );
                        })
                      )}
                      <td className="asist-td-total">{total > 0 ? presentes : "—"}</td>
                      <td className={`asist-td-pct${pct !== null ? (pct >= 85 ? " pct-ok" : pct >= 70 ? " pct-warn" : " pct-risk") : ""}`}>
                        {pct !== null ? pct : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="registro-leyenda">
            <span><i className="verde" />P · Presente</span>
            <span><i className="rojo" />A · Ausente</span>
            <span><i className="amarillo" />T · Tardanza</span>
            <span><i className="azul" />E · Excusa</span>
            <span style={{ color: "#94a3b8" }}>TOTAL y % · 2 excusas equivalen a 1 día presente</span>
          </div>

          {/* Días SIN docencia del mes activo (marcados desde Modo Aula):
              nota oficial de por qué esos días no tienen marcas */}
          {(() => {
            const delMes = suspensionesDocencia.filter(
              (s) => posicionEnCuadricula(s.fecha, anioEscolar)?.mes === mesActivo
            );
            if (!delMes.length) return null;
            return (
              <div style={{ marginTop: 14, padding: "10px 14px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8 }}>
                <strong style={{ fontSize: 13, color: "#92400e" }}>📌 Días sin docencia en {mesActivo}:</strong>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12.5, color: "#78350f" }}>
                  {delMes.map((s) => (
                    <li key={s.fecha}>
                      {new Date(`${s.fecha}T12:00:00`).toLocaleDateString("es-DO", { weekday: "long", day: "numeric" })}
                      {" — "}{s.etiqueta}{s.motivo ? ` (${s.motivo})` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
        </section>
      )}

      {tabActiva === "Competencias" && (
        <section className="registro-panel">
          <div className="registro-section-head">
            <h2>Promedios por competencia</h2>
            <p>Promedio del grupo en cada período por competencia específica — {area}.</p>
          </div>

          <div className="registro-table-scroll">
            <table className="registro-table rs-tabla-comp">
              <thead>
                <tr>
                  <th>Competencia</th>
                  <th>P1 (prom.)</th>
                  <th>P2 (prom.)</th>
                  <th>P3 (prom.)</th>
                  <th>P4 (prom.)</th>
                  <th>PC (prom. grupo)</th>
                </tr>
              </thead>
              <tbody>
                {codigosComp.map((codigo, ci) => {
                  // Promedio del grupo por período para esta competencia
                  const promsPorPeriodo = [0, 1, 2, 3].map((pi) => {
                    const vals = estudiantes.map((est) => {
                      const notas = getNotasEstudiante(est.id);
                      const per = notas.competencias[ci]?.periodos[pi];
                      if (!per) return 0;
                      return notaFinalPeriodo(per);
                    }).filter((v) => v > 0);
                    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
                  });
                  const pcValidos = promsPorPeriodo.filter((v) => v !== null);
                  // Se calcula con los promedios exactos; solo se muestra con 1 decimal
                  const pcProm = pcValidos.length ? pcValidos.reduce((a, b) => a + b, 0) / pcValidos.length : null;
                  return (
                    <tr key={ci}>
                      <td className="rs-comp-label">
                        <span className={`rs-comp-badge rs-comp-badge-${ci + 1}`}>C{ci + 1}</span>
                        {codigo}
                      </td>
                      {promsPorPeriodo.map((v, pi) => (
                        <td key={pi} className={v !== null ? (v >= MINIMO_APROBATORIO ? "rs-nota-ok" : "rs-nota-risk") : ""}>
                          {v !== null ? mostrarDecimales(v, 1, { fijos: true }) : "—"}
                        </td>
                      ))}
                      <td className={`rs-cf-cell ${pcProm !== null ? (pcProm >= MINIMO_APROBATORIO ? "rs-nota-ok" : "rs-nota-risk") : ""}`}>
                        <strong>{pcProm !== null ? mostrarDecimales(pcProm, 1, { fijos: true }) : "—"}</strong>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="rs-nota-pie">
            * Los promedios se calculan sobre los estudiantes que ya tienen nota ingresada en la pestaña Calificaciones.
            P = nota del período · RP se usa cuando P &lt; 70.
          </p>
        </section>
      )}

      {tabActiva === "Indicadores" && (() => {
        const filas = estudiantes.map((est) => {
          const notas = getNotasEstudiante(est.id);
          return { est, ...calcularResumenEstudiante(notas) };
        });
        const conNotas   = filas.filter((f) => f.cf > 0);
        const aprobados  = conNotas.filter((f) => f.situacion === "Aprobado");
        const completiva = conNotas.filter((f) => f.situacion === "Completiva");
        const extraord   = conNotas.filter((f) => f.situacion === "Extraordinaria");
        const reprobados = conNotas.filter((f) => f.reprobado);
        const enRiesgo   = conNotas.filter((f) => f.cf > 0 && f.cf < MINIMO_APROBATORIO && f.situacion !== "Completiva" && f.situacion !== "Extraordinaria");

        return (
          <section className="registro-panel">
            <div className="registro-section-head">
              <h2>Situación del grupo</h2>
              <p>Seguimiento real basado en las calificaciones ingresadas · {conNotas.length} de {estudiantes.length} estudiantes con notas.</p>
            </div>

            <div className="rs-indicadores-grid">
              <article className="rs-ind-card rs-ind-ok">
                <strong>{aprobados.length}</strong>
                <span>Aprobados directamente</span>
                <small>C.F. ≥ 70</small>
              </article>
              <article className="rs-ind-card rs-ind-comp">
                <strong>{completiva.length}</strong>
                <span>Aprobaron completiva</span>
                <small>C.C.F. ≥ 70</small>
              </article>
              <article className="rs-ind-card rs-ind-extra">
                <strong>{extraord.length}</strong>
                <span>Aprobaron extraordinaria</span>
                <small>C.EX.F. ≥ 70</small>
              </article>
              <article className="rs-ind-card rs-ind-risk">
                <strong>{reprobados.length}</strong>
                <span>Reprobados</span>
                <small>No aprobaron ninguna instancia</small>
              </article>
            </div>

            {enRiesgo.length > 0 && (
              <div className="rs-en-riesgo">
                <h3>⚠️ Estudiantes en riesgo (C.F. &lt; 70)</h3>
                <div className="rs-riesgo-lista">
                  {enRiesgo.map(({ est, cf, ccf }) => (
                    <div key={est.id} className="rs-riesgo-item">
                      <span className="rs-riesgo-nombre">{est.nombre}</span>
                      <span className="rs-riesgo-cf">C.F. {cf}</span>
                      {ccf > 0 && <span className="rs-riesgo-ccf">C.C.F. {ccf}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {conNotas.length === 0 && (
              <p className="rs-nota-pie" style={{ marginTop: "24px" }}>
                Aún no hay notas ingresadas. Ve a la pestaña <strong>Calificaciones</strong> para comenzar a registrar.
              </p>
            )}

            {/* Fase 9 — mapa de avance curricular por indicador oficial */}
            <div className="registro-section-head" style={{ marginTop: "32px" }}>
              <h2>Avance curricular por indicador</h2>
              <p>
                Logro agregado desde las evaluaciones de instrumentos (Modo Aula e Instrumentos).
                Los indicadores en rojo son candidatos a refuerzo en la próxima unidad.
              </p>
            </div>
            {!avanceCurricular ? (
              <p className="rs-nota-pie">Cargando avance curricular…</p>
            ) : avanceCurricular.porIndicador.length === 0 ? (
              <p className="rs-nota-pie">
                Aún no hay evaluaciones de instrumentos para este curso. Evalúa desde{" "}
                <strong>Modo Aula</strong> o <strong>Instrumentos</strong> y el avance aparecerá aquí.
              </p>
            ) : (
              <div className="registro-table-scroll">
                <table className="registro-table">
                  <thead>
                    <tr>
                      <th>Nivel</th>
                      <th>Indicador</th>
                      <th>Logro</th>
                      <th>Evaluaciones</th>
                      <th>En apoyo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {avanceCurricular.porIndicador.map((ind) => (
                      <tr key={ind.codigo}>
                        <td title={ind.nivel}>
                          {ind.nivel === "Logrado" ? "🟢" : ind.nivel === "En proceso" ? "🟡" : "🔴"} {ind.nivel}
                        </td>
                        <td>
                          <strong>{ind.codigo}</strong>
                          {textosIndicador.get(ind.codigo) ? ` — ${textosIndicador.get(ind.codigo)}` : ""}
                        </td>
                        <td><strong>{ind.promedio}%</strong></td>
                        <td>{ind.evaluaciones} ({ind.estudiantes} est.)</td>
                        <td>{ind.estudiantesApoyo > 0 ? `⚠️ ${ind.estudiantesApoyo}` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })()}

      {tabActiva === "Aspectos" && (
        <section className="registro-panel">
          <div className="registro-section-head">
            <h2>Especificación Curricular Aplicada por Período</h2>
            <p>
              Se completa automáticamente desde tus planificaciones. Solo aparecen las competencias
              e indicadores que realmente trabajaste en cada período.
            </p>
          </div>

          {["P1", "P2", "P3", "P4"].map((per, idx) => (
            <div key={per} className="curriculo-periodo-bloque">
              <div className="curriculo-periodo-header">
                <span className="curriculo-periodo-chip">Período {idx + 1}</span>
                <span className="curriculo-periodo-titulo">Especificación Curricular Aplicada por Período</span>
              </div>
              <table className="curriculo-tabla">
                <thead>
                  <tr>
                    <th className="curriculo-th-ce">CE</th>
                    <th className="curriculo-th-il">Indicadores de Logro</th>
                    <th className="curriculo-th-cont">Contenidos Claves</th>
                  </tr>
                </thead>
                <tbody>
                  {competencias.some((comp) => comp.nombre || comp.indicadoresLogro?.length) ? (
                    competencias.map((comp, ci) => (
                      <tr key={`${per}-${comp.id || ci}`}>
                        <td className="curriculo-td-ce">
                          <strong>{comp.id || `CE-${ci + 1}`}</strong>
                        </td>
                        <td className="curriculo-td-il">
                          <strong>{comp.nombre || `Competencia ${ci + 1}`}</strong>
                          {comp.indicadoresLogro?.length > 0 ? (
                            <ul>
                              {comp.indicadoresLogro.map((indicador, idxIl) => (
                                <li key={`${per}-${ci}-${idxIl}`}>{textoIndicador(indicador)}</li>
                              ))}
                            </ul>
                          ) : (
                            <p className="curriculo-vacio">Sin indicadores cargados para esta competencia.</p>
                          )}
                        </td>
                        <td className="curriculo-td-cont">
                          {[
                            ...(comp.contenidos?.conceptuales || []),
                            ...(comp.contenidos?.procedimentales || []),
                            ...(comp.contenidos?.actitudinales || []),
                          ].slice(0, 5).map((contenido, idxCont) => (
                            <span key={`${per}-${ci}-cont-${idxCont}`}>{contenido}</span>
                          ))}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td className="curriculo-td-ce" />
                      <td className="curriculo-td-il">
                        <p className="curriculo-vacio">
                          Los indicadores se completarán automáticamente cuando registres planificaciones
                          con códigos CE e IL para este período.
                        </p>
                      </td>
                      <td className="curriculo-td-cont" />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ))}

          <p className="curriculo-nota">
            📌 El MINERD indica: <em>"Los aspectos esenciales de la planificación, su ejecución y evaluación
            ofrecen los insumos que se utilizarán para las precisiones curriculares."</em>
          </p>
        </section>
      )}

      {tabActiva === "Instrumentos" && (
        <section className="registro-panel">
          <div className="registro-section-head">
            <h2>Instrumentos y aspectos evaluables</h2>
            <p>Columnas automáticas creadas desde instrumentos, con edición manual y autoguardado de notas.</p>
          </div>

          <div className={`registro-distribucion ${mensajeDistribucionAspectos.tipo}`}>
            <strong>{mensajeDistribucionAspectos.texto}</strong>
            <span>Total activo: {totalAspectosActivos}/100 puntos</span>
            <span>Banco anual: {evidenciasCurso.length} evidencia(s)</span>
            <button type="button" className="mini-btn" onClick={crearAspectoManual}>Agregar aspecto manual</button>
            <small>
              {estadoNotasAspectos === "saving" && "Guardando..."}
              {estadoNotasAspectos === "saved" && "Guardado"}
              {estadoNotasAspectos === "error" && "Error al guardar"}
              {estadoNotasAspectos === "sin_lectura" && "🚫 Sin lectura de las notas: no se guarda"}
            </small>
          </div>

          {/* Regla 10: ponderación real de los instrumentos por período */}
          {advertenciasPonderacion.map((adv) => (
            <div key={adv.periodo} className="registro-distribucion warn" style={{ marginTop: 8 }}>
              <strong>⚠️ {adv.periodo}: {adv.advertencia}</strong>
              <span>
                Se normalizará proporcionalmente al calcular (factor ×{adv.factorNormalizacion.toFixed(2)}),
                pero revisa la ponderación de tus instrumentos.
              </span>
            </div>
          ))}

          {registroAspectos.length === 0 ? (
            <div className="registro-empty-state">
              <strong>No hay aspectos evaluables todavía.</strong>
              <p>Crea un instrumento desde Instrumentos o agrega un aspecto manual para iniciar el registro.</p>
            </div>
          ) : (
            <>
              <div className="registro-aspectos-editor">
                {registroAspectos.map((aspecto) => (
                  <article key={aspecto.aspectoId} className="registro-aspecto-card">
                    <span>{aspecto.origen === "instrumento" ? "Instrumento" : "Manual"}</span>
                    <input
                      value={aspecto.nombre || ""}
                      onChange={(e) => actualizarAspecto(aspecto.aspectoId, "nombre", e.target.value)}
                      aria-label="Nombre del aspecto"
                    />
                    <label>
                      Puntos
                      <input
                        type="number"
                        min="0"
                        value={aspecto.puntajeMaximo || 0}
                        onChange={(e) => actualizarAspecto(aspecto.aspectoId, "puntajeMaximo", e.target.value)}
                      />
                    </label>
                    <label>
                      Estado
                      <select value={aspecto.estado || "activo"} onChange={(e) => actualizarAspecto(aspecto.aspectoId, "estado", e.target.value)}>
                        <option value="activo">Activo</option>
                        <option value="inactivo">Inactivo</option>
                      </select>
                    </label>
                  </article>
                ))}
              </div>

              <div className="registro-table-scroll">
                <table className="registro-table registro-instrumentos-table">
                  <thead>
                    <tr>
                      <th className="sticky-name">Estudiante</th>
                      {aspectosActivos.map((aspecto) => (
                        <th key={aspecto.aspectoId}>
                          {aspecto.nombre}
                          <br />
                          <small>{aspecto.puntajeMaximo} pts</small>
                        </th>
                      ))}
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {estudiantes.map((estudiante) => {
                      const total = calcularTotalInstrumental(estudiante.id);
                      return (
                        <tr key={estudiante.id}>
                          <td className="sticky-name">{estudiante.nombre}</td>
                          {aspectosActivos.map((aspecto) => {
                            const nota = obtenerNotaAspecto(estudiante.id, aspecto.aspectoId);
                            return (
                              <td key={aspecto.aspectoId}>
                                <div className="registro-nota-aspecto">
                                  <input
                                    type="number"
                                    min="0"
                                    max={aspecto.puntajeMaximo || 0}
                                    step="any"
                                    value={nota?.valorObtenido ?? ""}
                                    placeholder="Pendiente"
                                    onChange={(e) => actualizarNotaAspecto(estudiante, aspecto, e.target.value)}
                                  />
                                  <button type="button" onClick={() => crearEvidenciaDesdeNota(estudiante, aspecto)}>Evidencia</button>
                                </div>
                                {/* Origen de la nota (hilo pedagógico) */}
                                {nota?.desactualizado ? (
                                  <small style={{ display: "block", color: "#b45309", fontWeight: 700 }}>
                                    ⚠️ Nuevo cálculo: {dosDecimales(nota.valorCalculado)}
                                    <button
                                      type="button"
                                      className="mini-btn"
                                      style={{ marginLeft: 4 }}
                                      title="Reemplazar tu ajuste manual por el cálculo automático"
                                      onClick={() => aceptarCalculoNota(estudiante, aspecto)}
                                    >
                                      Aceptar
                                    </button>
                                  </small>
                                ) : nota?.ajusteManual ? (
                                  <small style={{ display: "block", color: "#6d28d9" }} title={nota.motivoAjuste || "Ajuste manual"}>
                                    ✏️ Editada{nota.valorCalculado !== undefined && nota.valorCalculado !== null ? ` (auto: ${dosDecimales(nota.valorCalculado)})` : ""}
                                  </small>
                                ) : nota?.origen === "instrumento" ? (
                                  <small style={{ display: "block", color: "#047857" }}>
                                    🤖 Automática{nota.esParcial ? " · parcial" : ""}
                                  </small>
                                ) : null}
                              </td>
                            );
                          })}
                          <td className={total.porcentaje >= MINIMO_APROBATORIO ? "rs-nota-ok" : total.porcentaje > 0 ? "rs-nota-risk" : ""}>
                            <strong>{total.totalObtenido}/{total.totalMaximo}</strong>
                            <br />
                            <small>{total.pendientes > 0 ? `${total.pendientes} pendiente(s)` : `${total.porcentaje}%`}</small>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {tabActiva === "Evaluaciones" && (
        <section className="registro-panel">
          <div className="registro-section-head">
            <h2>Evaluaciones desde instrumentos</h2>
            <p>Consolidado automático desde rúbricas, listas de cotejo, escalas y otros instrumentos aplicados.</p>
          </div>

          {/* Fase 12: Banco de evidencias del curso, filtrable */}
          {evidenciasCurso.length > 0 && (() => {
            const nombrePorId = new Map(estudiantes.map((est) => [String(est.id), est.nombre]));
            const tiposEvidencia = [...new Set(evidenciasCurso.map((e) => e.tipo).filter(Boolean))];
            const filtradas = evidenciasCurso.filter((e) =>
              (filtroEvidenciaEst === "Todos" || String(e.estudianteId) === filtroEvidenciaEst) &&
              (filtroEvidenciaTipo === "Todos" || e.tipo === filtroEvidenciaTipo)
            );
            return (
              <div className="registro-evaluacion-card" style={{ marginBottom: 16 }}>
                <div className="registro-section-head compact">
                  <h3>Banco de evidencias del curso ({filtradas.length}/{evidenciasCurso.length})</h3>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <select
                      value={filtroEvidenciaEst}
                      onChange={(e) => setFiltroEvidenciaEst(e.target.value)}
                      aria-label="Filtrar evidencias por estudiante"
                    >
                      <option value="Todos">Estudiante: Todos</option>
                      {estudiantes.map((est) => (
                        <option key={est.id} value={String(est.id)}>{est.nombre}</option>
                      ))}
                    </select>
                    <select
                      value={filtroEvidenciaTipo}
                      onChange={(e) => setFiltroEvidenciaTipo(e.target.value)}
                      aria-label="Filtrar evidencias por tipo"
                    >
                      <option value="Todos">Tipo: Todos</option>
                      {tiposEvidencia.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div style={{ display: "grid", gap: 4, maxHeight: 260, overflowY: "auto", fontSize: 13 }}>
                  {filtradas.slice(0, 60).map((evidencia) => (
                    <div key={evidencia.evidenciaId || evidencia.id} style={{ display: "flex", gap: 8, flexWrap: "wrap", borderBottom: "1px solid #f1f5f9", padding: "3px 0" }}>
                      <span>{new Date(evidencia.fecha || evidencia.creadoEn || Date.now()).toLocaleDateString("es-DO")}</span>
                      <strong>{nombrePorId.get(String(evidencia.estudianteId)) || evidencia.estudianteId}</strong>
                      <span>{evidencia.titulo || evidencia.tema || "Evidencia"}</span>
                      <span style={{ color: "#64748b" }}>
                        {evidencia.calificacionAsociada ?? evidencia.calificacion ?? "—"}
                        {evidencia.puntajeMaximo ? `/${evidencia.puntajeMaximo}` : ""}
                        {evidencia.nivelLogro ? ` · ${evidencia.nivelLogro}` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {evaluacionesConsolidadas.length === 0 ? (
            <div className="registro-empty-state">
              <strong>Aún no hay evaluaciones sincronizadas.</strong>
              <p>Aplica un instrumento desde el módulo Instrumentos y esta tabla se actualizará automáticamente.</p>
            </div>
          ) : (
            evaluacionesConsolidadas.map((evaluacion) => (
              <div key={evaluacion.id} className="registro-evaluacion-card">
                <div className="registro-section-head compact">
                  <h3>{evaluacion.actividad || "Evaluación vinculada"}</h3>
                  <p>
                    {evaluacion.competencia || "Competencia"} · {evaluacion.periodo || "Período"} ·
                    Estrategia: {evaluacion.estrategia || "No especificada"}
                  </p>
                </div>
                <div className="registro-trazabilidad">
                  <span>Fuente: Planificación</span>
                  <span>Planificación: {evaluacion.referencias?.planificacionId || evaluacion.planificacionId || "sin referencia"}</span>
                  <span>{Object.keys(evaluacion.evidencias || {}).length} evidencias</span>
                </div>
                <div className="registro-indicadores-lista">
                  {(evaluacion.indicadores || []).map((indicador, index) => (
                    <span key={`${evaluacion.id}-ind-${index}`}>{textoIndicador(indicador)}</span>
                  ))}
                </div>
                <div className="registro-table-scroll">
                  <table className="registro-table">
                    <thead>
                      <tr>
                        <th className="sticky-name">Estudiante</th>
                        {evaluacion.instrumentosLista.map((instrumento) => (
                          <th key={instrumento.id}>{instrumento.tipo}<br /><small>{instrumento.valorMaximo} pts</small></th>
                        ))}
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {evaluacion.estudiantesLista.map((estudiante) => (
                        <tr key={estudiante.id}>
                          <td className="sticky-name">{estudiante.nombre}</td>
                          {evaluacion.instrumentosLista.map((instrumento) => {
                            const aplicacion = estudiante.instrumentos?.[instrumento.id];
                            return (
                              <td key={instrumento.id} className={aplicacion ? "rs-nota-ok" : ""}>
                                {aplicacion ? `${aplicacion.puntosObtenidos}/${aplicacion.valorMaximo}` : "—"}
                              </td>
                            );
                          })}
                          <td className={estudiante.porcentaje >= MINIMO_APROBATORIO ? "rs-nota-ok" : estudiante.porcentaje > 0 ? "rs-nota-risk" : ""}>
                            <strong>{estudiante.totalObtenido || 0}/{estudiante.totalMaximo || evaluacion.valorTotal || 0}</strong>
                            <br />
                            <small>{estudiante.porcentaje || 0}%</small>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {tabActiva === "Calificaciones" && (
  <section className="registro-panel rg-panel">
    <div className="registro-section-head">
      <h2>Calificaciones por Competencias</h2>
      <p>Registro Oficial MINERD — {area} · {cursoNombre}</p>
    </div>

    {/* ── Panel live de evaluación ── */}
    {resumen.conNotas > 0 && (
      <div style={{
        display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center',
        padding: '10px 14px', marginBottom: 14,
        background: '#f8faff', border: '1px solid #e2e8f0', borderRadius: 10,
      }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#8a96ab', marginRight: 4 }}>
          LIVE · {resumen.conNotas}/{estudiantes.length} con notas
        </div>
        {[
          { label: 'Logrado',    color: '#16a34a', bg: '#dcfce7', count: resumen.aprobados },
          { label: 'En proceso', color: '#d97706', bg: '#fef9c3', count: resumen.enRiesgo  },
          { label: 'Sin notas',  color: '#94a3b8', bg: '#f1f5f9', count: estudiantes.length - resumen.conNotas },
        ].map(({ label, color, bg, count }) => (
          <div key={label} style={{
            display: 'flex', alignItems: 'center', gap: 6,
            background: bg, borderRadius: 20,
            padding: '3px 10px', fontSize: 12,
          }}>
            <span style={{
              width: 8, height: 8, borderRadius: '50%',
              background: color, display: 'inline-block',
            }} />
            <span style={{ fontWeight: 700, color }}>{count}</span>
            <span style={{ color: '#475569' }}>{label}</span>
          </div>
        ))}
        {resumen.promedioCompetencias > 0 && (
          <div style={{
            marginLeft: 'auto', fontSize: 12, color: '#475569',
          }}>
            Promedio: <strong style={{
              color: resumen.promedioCompetencias >= MINIMO_APROBATORIO ? '#16a34a' : '#dc2626',
            }}>{resumen.promedioCompetencias}</strong>
          </div>
        )}
      </div>
    )}

    <div className="rg-scroll-wrapper">
      <table className="rg-table">
        <thead>
          <tr>
            <th rowSpan={3} className="rg-th rg-th-fixed rg-th-num">N.º</th>
            <th rowSpan={3} className="rg-th rg-th-fixed rg-th-nombre">ESTUDIANTE</th>
            <th colSpan={cantidadCompetencias * 8} className="rg-th rg-th-section rg-section-comp">COMPETENCIAS ESPECÍFICAS</th>
            <th colSpan={cantidadCompetencias + 1}  className="rg-th rg-th-section rg-section-prom">PROMEDIO DE COMPETENCIAS ESPECÍFICAS</th>
            <th colSpan={4}  className="rg-th rg-th-section rg-section-completiva">CALIFICACIÓN COMPLETIVA</th>
            <th colSpan={4}  className="rg-th rg-th-section rg-section-extra">CALIFICACIÓN EXTRAORDINARIA</th>
            <th colSpan={2}  className="rg-th rg-th-section rg-section-especial">CALIFICACIONES ESPECIALES</th>
            <th colSpan={3}  className="rg-th rg-th-section rg-section-situacion">SITUACIÓN FINAL EN LA ASIGNATURA</th>
          </tr>
          <tr>
            {codigosComp.map((codigo, ci) => {
              const enColumna = registroColumnas.columnas[ci]?.codigos || [{ codigo, nombre: COMP_DESCRIPCIONES[codigo] || codigo }];
              return (
                <th key={`ch-${ci}`} colSpan={8} className={`rg-th rg-th-comp rg-comp-${ci + 1}`}>
                  {enColumna.map((c) => (
                    <div key={c.codigo} className="rg-grupo-item">
                      <span className="rg-comp-code">{c.codigo}- </span>
                      <span className="rg-comp-name">{c.nombre || c.codigo}</span>
                    </div>
                  ))}
                </th>
              );
            })}
            {codigosComp.map((_, ci) => (
              <th key={`prom-head-${ci}`} className="rg-th rg-th-prom">C{ci + 1}</th>
            ))}
            <th className="rg-th rg-th-prom rg-th-cf-col">C.F.</th>
            <th className="rg-th rg-th-completiva">50% C.F.</th>
            <th className="rg-th rg-th-completiva">C.E.C.</th>
            <th className="rg-th rg-th-completiva">50% C.E.C.</th>
            <th className="rg-th rg-th-completiva rg-th-cf-col">C.C.F.</th>
            <th className="rg-th rg-th-extra">30% C.F.</th>
            <th className="rg-th rg-th-extra">C.E.EX.</th>
            <th className="rg-th rg-th-extra">70% C.E.EX.</th>
            <th className="rg-th rg-th-extra rg-th-cf-col">C.EX.F.</th>
            <th className="rg-th rg-th-especial">C.F.</th>
            <th className="rg-th rg-th-especial">C.E.</th>
            <th className="rg-th rg-th-situacion">A</th>
            <th className="rg-th rg-th-situacion">R</th>
            <th className="rg-th rg-th-situacion">Estado</th>
          </tr>
          <tr>
            {codigosComp.flatMap((_, ci) =>
              ["P1","RP1","P2","RP2","P3","RP3","P4","RP4"].map((p) => (
                <th key={`ph-${ci}-${p}`} className={`rg-th rg-th-periodo ${p.startsWith("RP") ? "rg-th-rp" : "rg-th-p"}`}>{p}</th>
              ))
            )}
            {Array.from({ length: 18 }, (_, i) => (
              <th key={`e-${i}`} className="rg-th rg-th-empty"> </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {estudiantes.map((est, rowIdx) => {
            const notas = getNotasEstudiante(est.id);
            const { compAvgs, cfExacto, cf, ccf, cexf, partes, necesitaComp, necesitaExtra, situacion, aprobado, reprobado } =
              calcularResumenEstudiante(notas);

            const ceComp   = Number(notas.ceCompletiva)     || 0;
            const ceExtra  = Number(notas.ceExtraordinaria) || 0;
            const cfDisplay = cf >= MINIMO_APROBATORIO ? cf : ccf >= MINIMO_APROBATORIO ? ccf : cexf >= MINIMO_APROBATORIO ? cexf : cf || 0;
            const ceDisplay = cf >= MINIMO_APROBATORIO ? 0  : ccf >= MINIMO_APROBATORIO ? ceComp : cexf >= MINIMO_APROBATORIO ? ceExtra : 0;
            // La completiva no aplica si aprobó directo (C.F. ≥ 70): su columna va
            // entera en «—», como la extraordinaria
            const compAplica = completivaAplica({ cf });
            // Partes EXACTAS (Art. 51-52): se suman y se redondea una sola vez en la C.C.F. / C.EX.F.
            const p50cf    = compAplica && cf > 0     ? partes.completivaCF      : 0;
            const p50cec   = compAplica && ceComp > 0 ? partes.completivaExamen  : 0;
            // La extraordinaria no aplica si aprobó (C.F. o completiva ≥ 70) ni con
            // la completiva pendiente: toda su columna va en «—», como la C.C.F.
            const extraAplica = extraordinariaAplica({ cf, ccf, cexf });
            const p30cf    = extraAplica && cf > 0      ? partes.extraordinariaCF      : 0;
            const p70ceex  = extraAplica && ceExtra > 0 ? partes.extraordinariaExamen : 0;
            const estadoKey = situacion.toLowerCase().replace(/\s/g, "-");

            return (
              <tr key={est.id} className={rowIdx % 2 === 0 ? "rg-row-even" : "rg-row-odd"}>
                <td className="rg-td rg-td-fixed rg-td-num">{rowIdx + 1}</td>
                <td className="rg-td rg-td-fixed rg-td-nombre">{est.nombre}</td>

                {notas.competencias.flatMap((comp, ci) =>
                  comp.periodos.flatMap((per, pi) => {
                    const pVal = Number(per.p) || 0;
                    const rpOk = pVal >= MINIMO_APROBATORIO;
                    return [
                      <td key={`${est.id}-c${ci}p${pi}-p`} className={`rg-td rg-td-nota rg-comp-bg-${ci+1}`}>
                        <input type="number" min="0" max="100" value={mostrarPeriodo(per.p)}
                          onChange={(e) => actualizarNotaEstudiante(est.id, ci, pi, "p", e.target.value)}
                          className="rg-input-nota" />
                        {per.desactualizado && per.valorCalculado !== null && per.valorCalculado !== undefined && (
                          <button type="button" onClick={() => aceptarCalculoCelda(est.id, ci, pi)}
                            title={`Nota a mano: ${mostrarPeriodo(per.p)}. Desde los indicadores: ${mostrarPeriodo(per.valorCalculado)}. Clic para usar el cálculo.`}
                            style={{ display: "block", margin: "2px auto 0", padding: "0 4px", fontSize: 10, fontWeight: 700, color: "#b45309", background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: 4, cursor: "pointer" }}>
                            ⚠️ {mostrarPeriodo(per.valorCalculado)}
                          </button>
                        )}
                        {per.p !== "" && per.p !== null && per.p !== undefined && (
                          <button type="button" onClick={() => setCeldaDesglose({ estId: est.id, nombre: est.nombre, columna: ci, periodo: pi })}
                            title="De dónde sale esta nota"
                            aria-label={`De dónde sale la nota de ${est.nombre}, columna ${ci + 1}, P${pi + 1}`}
                            style={{ display: "block", margin: "2px auto 0", padding: "0 4px", fontSize: 10, lineHeight: 1.4, color: "#4338ca", background: "#eef2ff", border: "1px solid #c7d2fe", borderRadius: 4, cursor: "pointer" }}>
                            🔍
                          </button>
                        )}
                      </td>,
                      <td key={`${est.id}-c${ci}p${pi}-rp`} className={`rg-td rg-td-nota ${rpOk ? "rg-td-rp-ok" : "rg-td-rp-pend"} rg-comp-bg-${ci+1}`}>
                        {rpOk
                          ? <span className="rg-rp-ok">✓</span>
                          : <>
                              <input type="number" min="0" max="100" value={per.rp}
                                onChange={(e) => actualizarNotaEstudiante(est.id, ci, pi, "rp", e.target.value)}
                                title={TEXTO_RP}
                                aria-invalid={rpMenorQueP(per) || undefined}
                                className={`rg-input-nota rg-input-rp${rpMenorQueP(per) ? " rg-input-rp-error" : ""}`} />
                              {rpMenorQueP(per) && (
                                <small className="rg-rp-aviso" role="alert" title={`RP ${per.rp} es menor que P ${mostrarPeriodo(per.p)}. En la RP va P + lo obtenido en la recuperación: no puede ser menor que P. No cuenta hasta que la corrijas: la final del período se queda en P.`}>
                                  RP &lt; P · no cuenta
                                </small>
                              )}
                            </>
                        }
                      </td>,
                    ];
                  })
                )}

                {compAvgs.map((avg, ci) => (
                  <td key={`avg-${ci}`} className="rg-td rg-td-prom">
                    <strong className={avg >= MINIMO_APROBATORIO ? "nota-ok" : avg > 0 ? "nota-riesgo" : ""}>
                      {avg > 0 ? mostrarDecimales(avg) : "—"}
                    </strong>
                  </td>
                ))}
                <td className="rg-td rg-td-cf-cell">
                  {cfExacto > 0 ? (
                    <span className="rg-cf-formula">
                      <span className="rg-cf-decimal">{mostrarDecimales(cfExacto, 2, { fijos: true })}</span>
                      <span className={`rg-cf-entero ${cf >= MINIMO_APROBATORIO ? "nota-ok" : "nota-riesgo"}`}>{cf}</span>
                    </span>
                  ) : "—"}
                </td>

                <td className="rg-td rg-td-completiva">{p50cf > 0 ? mostrarDecimales(p50cf) : "—"}</td>
                <td className="rg-td rg-td-completiva">
                  {necesitaComp
                    ? <input type="number" min="0" max="100" value={notas.ceCompletiva}
                        onChange={(e) => actualizarExtraEstudiante(est.id, "ceCompletiva", e.target.value)}
                        className="rg-input-nota rg-input-extra" placeholder="—" />
                    : <span className="rg-na">—</span>}
                </td>
                <td className="rg-td rg-td-completiva">{p50cec > 0 ? mostrarDecimales(p50cec) : "—"}</td>
                <td className="rg-td rg-td-completiva rg-td-cf-cell">
                  <strong className={compAplica && ccf >= MINIMO_APROBATORIO ? "nota-ok" : compAplica && ccf > 0 ? "nota-riesgo" : ""}>{compAplica && ccf > 0 ? ccf : "—"}</strong>
                </td>

                <td className="rg-td rg-td-extra">{p30cf > 0 ? mostrarDecimales(p30cf) : "—"}</td>
                <td className="rg-td rg-td-extra">
                  {necesitaExtra
                    ? <input type="number" min="0" max="100" value={notas.ceExtraordinaria}
                        onChange={(e) => actualizarExtraEstudiante(est.id, "ceExtraordinaria", e.target.value)}
                        className="rg-input-nota rg-input-extra" placeholder="—" />
                    : <span className="rg-na">—</span>}
                </td>
                <td className="rg-td rg-td-extra">{p70ceex > 0 ? mostrarDecimales(p70ceex) : "—"}</td>
                <td className="rg-td rg-td-extra rg-td-cf-cell">
                  <strong className={extraAplica && cexf >= MINIMO_APROBATORIO ? "nota-ok" : extraAplica && cexf > 0 ? "nota-riesgo" : ""}>{extraAplica && cexf > 0 ? cexf : "—"}</strong>
                </td>

                <td className="rg-td rg-td-especial">{cfDisplay > 0 ? cfDisplay : "—"}</td>
                <td className="rg-td rg-td-especial">{ceDisplay > 0 ? ceDisplay : "—"}</td>

                <td className="rg-td rg-td-situacion rg-td-check">{aprobado  ? "✓" : ""}</td>
                <td className="rg-td rg-td-situacion rg-td-check">{reprobado ? "✗" : ""}</td>
                <td className={`rg-td rg-td-situacion rg-td-estado rg-estado-${estadoKey}`}>{situacion}</td>
              </tr>
            );
          })}
          {/* Fila de media del grupo */}
          {(() => {
            const mediaData = codigosComp.map((_, ci) =>
              Array.from({ length: 4 }, (_, pi) => {
                const pVals  = estudiantes.map(est => Number(getNotasEstudiante(est.id).competencias[ci]?.periodos[pi]?.p)).filter(v => v > 0);
                const rpVals = estudiantes.flatMap(est => {
                  const n = getNotasEstudiante(est.id);
                  const pv = Number(n.competencias[ci]?.periodos[pi]?.p) || 0;
                  const rv = Number(n.competencias[ci]?.periodos[pi]?.rp) || 0;
                  return pv < MINIMO_APROBATORIO && rv > 0 && rv >= pv ? [rv] : [];
                });
                return {
                  p:  pVals.length  ? Math.round(pVals.reduce((a,b)=>a+b,0)/pVals.length)   : 0,
                  rp: rpVals.length ? Math.round(rpVals.reduce((a,b)=>a+b,0)/rpVals.length) : 0,
                };
              })
            );
            const mediaAvg = codigosComp.map((_, ci) => {
              const vals = estudiantes.map(est => calcularResumenEstudiante(getNotasEstudiante(est.id)).compAvgs[ci]).filter(v => v > 0);
              return vals.length ? vals.reduce((a,b)=>a+b,0)/vals.length : 0;
            });
            const mediaCF = (() => {
              const vals = estudiantes.map(est => calcularResumenEstudiante(getNotasEstudiante(est.id)).cf).filter(v => v > 0);
              return vals.length ? Math.round(vals.reduce((a,b)=>a+b,0)/vals.length) : 0;
            })();
            return (
              <tr className="rg-row-media">
                <td className="rg-td rg-td-fixed rg-td-num">—</td>
                <td className="rg-td rg-td-fixed rg-td-nombre rg-td-media-label">c. Media</td>
                {mediaData.flatMap((periodos, ci) =>
                  periodos.flatMap(({ p, rp }, pi) => [
                    <td key={`m-c${ci}p${pi}-p`}  className={`rg-td rg-td-nota rg-comp-bg-${ci+1}`}>{p  > 0 ? p  : "—"}</td>,
                    <td key={`m-c${ci}p${pi}-rp`} className={`rg-td rg-td-nota rg-td-rp-pend rg-comp-bg-${ci+1}`}>{rp > 0 ? rp : ""}</td>,
                  ])
                )}
                {mediaAvg.map((avg, ci) => (
                  <td key={`ma-${ci}`} className="rg-td rg-td-prom">
                    <strong className={avg >= MINIMO_APROBATORIO ? "nota-ok" : avg > 0 ? "nota-riesgo" : ""}>{avg > 0 ? mostrarDecimales(avg) : "—"}</strong>
                  </td>
                ))}
                <td className="rg-td rg-td-cf-cell">
                  {mediaCF > 0 ? <span className="rg-cf-formula"><span className={`rg-cf-entero ${mediaCF >= MINIMO_APROBATORIO ? "nota-ok" : "nota-riesgo"}`}>{mediaCF}</span></span> : "—"}
                </td>
                {Array.from({ length: 13 }, (_, i) => <td key={`me-${i}`} className="rg-td"> </td>)}
              </tr>
            );
          })()}
        </tbody>
      </table>
    </div>
    <div className="rg-leyenda">
      <span><b>P</b> = Nota del período</span>
      <span className="rg-leyenda-rp"><b>RP</b> = {TEXTO_RP}</span>
      <span><b>C.F.</b> = Calificación final</span>
      <span><b>C.E.C.</b> = Examen completivo (si C.F. &lt; 70)</span>
      <span><b>C.E.EX.</b> = Examen extraordinario (si C.C.F. &lt; 70)</span>
      <span><b>✓ en RP</b> = Período aprobado sin recuperación</span>
    </div>
  </section>
)}

    </div>
  );
}

export default RegistroPage;
