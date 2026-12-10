import { useEffect, useRef, useState } from "react";
import { fechaRD } from "../utils/fechaRD.js";
import { generarUnidadAprendizaje, formatearUnidadHTML, formatearGuiaMaestroHTML, planMaestroParaGuardar, regenerarFaseUnidad, datosGeneracionDe } from "../services/unidadAprendizajeService";
import { generarGuiaMaestro } from "../services/guiaMaestroService.js";
import { cosecharGuia } from "../services/bancoGuiasService.js";
import { leerSesion, guardarSesion } from "../services/planificacionSesionCache.js";
import { clearGenerationJob, startGenerationJob, subscribeGenerationJobs } from "../services/planificacionBackgroundJobs.js";
import { conReanudacion } from "../services/reanudacionGeneracion.js";
import { pieDeVersion } from "../utils/buildInfo.js";
import { auth, consultarCupoGrado, reservarCupoGrado, consultarTemaEnHistorial, registrarTemaEnHistorial } from "../firebase";
import { esUsuarioDocenteOS } from "../utils/permisos.js";
import { actualizarUnidadGuardada, datosBloqueoRegeneracion, destinoGuardadoUnidad, guardarPlanificacionConHilo, obtenerIndicadoresTrabajadosPrevios } from "../services/planificacionDataService.js";
import { bloqueoRegenerarFase, marcarFaseRevisada } from "../utils/origenFases.js";
import { claveCupoGrado } from "../utils/cupoGrado.js";
import { obtenerIndicadoresDebiles } from "../services/avanceCurricularService.js";
import { datosDiagnosticoParaGenerar } from "../services/diagnosticoIntegrationService.js";
import { applyAuditAction } from "../services/auditAcciones.js";
import { EventTracker } from "../services/ai/learning/EventTracker.js";
import { LEARNING_EVENTS, AGENT_IDS } from "../services/ai/knowledge/KnowledgeTypes.js";

const UNIDAD_JOB_ID = "unidad-aprendizaje";

// Se calcula al abrir el formulario (no al cargar el módulo) y en hora de República Dominicana
const datosIniciales = () => ({
  grado: "", seccion: "", area: "", asignatura: "",
  titulo: "", numSemanas: 4, diasPorSemana: 5,
  estrategiaTexto: "", situacionTexto: "", productoFinalTexto: "",
  productoFinalFormato: "", productoFinalProposito: "",
  productoFinalAudiencia: "", productoFinalSocializacion: "",
  contextoComunitario: "",
  zonaEscolar: "",
  puntoPartidaTexto: "",
  asignaturasVinculadasTexto: "",
  nombreDocente: "", regional: "", distrito: "",
  centro: "", codigoCentro: "",
  nivel: "", ciclo: "", modalidad: "", jornada: "",
  periodo: "", fechaInicio: fechaRD(),
  competenciasFundamentalesSeleccionadas: [],
});

export function useUnidadAprendizaje() {
  const depsRef = useRef({ estadoTemas: {}, setDialogoTema: () => {}, cargarHistorial: async () => {} });

  const syncDeps = (deps) => { depsRef.current = deps; };

  // Estado inicial desde el cache de sesión: si el docente generó una unidad
  // y navegó a otro menú, al volver la encuentra intacta para consultarla.
  const [unidadDatos, setUnidadDatos] = useState(() => leerSesion("unidad:datos", datosIniciales()));
  const [unidad, setUnidad] = useState(() => leerSesion("unidad:resultado", null));
  // Id de la planificación cargada del historial (o ya guardada en esta sesión):
  // «Guardar» y «Ya la revisé» la ACTUALIZAN; «Guardar como nueva» crea otra.
  const [planCargadoId, setPlanCargadoId] = useState(() => leerSesion("unidad:planId", null));
  // «Regenerar esta fase»: { fase, estado: trabajando|bloqueada|credito|no_disponible|error, motivo }
  const [regeneracionFase, setRegeneracionFase] = useState({ fase: null, estado: "", motivo: "" });
  const [cargandoUnidad, setCargandoUnidad] = useState(false);
  const [guardandoUnidad, setGuardandoUnidad] = useState(false);
  const [mensajeUnidad, setMensajeUnidad] = useState(null);

  useEffect(() => { guardarSesion("unidad:datos", unidadDatos); }, [unidadDatos]);
  useEffect(() => { guardarSesion("unidad:resultado", unidad); }, [unidad]);
  useEffect(() => { guardarSesion("unidad:planId", planCargadoId); }, [planCargadoId]);

  useEffect(() => subscribeGenerationJobs((jobs) => {
    const job = jobs.find((item) => item.id === UNIDAD_JOB_ID);
    if (!job) return;
    if (job.status === "running") {
      setCargandoUnidad(true);
      setMensajeUnidad({ tipo: "loading", texto: job.mensaje });
      return;
    }
    if (job.status === "success") {
      setCargandoUnidad(false);
      // Unidad recién generada: todavía no es ninguna planificación guardada
      if (job.result) { setUnidad(job.result); setPlanCargadoId(null); }
      setMensajeUnidad({ tipo: "success", texto: job.mensaje });
      return;
    }
    if (job.status === "error") {
      setCargandoUnidad(false);
      setMensajeUnidad({ tipo: "error", texto: job.mensaje });
    }
  }), []);

  // Etapa E: cupo de 1 plan activo por grado + asignatura (las secciones lo
  // comparten). Un tema ya trabajado solo AVISA; no bloquea.
  const generarUnidadConCupo = async ({ usarCredito = false, confirmarTemaRepetido = false } = {}) => {
    const { setDialogoTema } = depsRef.current;
    const temaUnidad = (unidadDatos.tema || unidadDatos.titulo)?.trim();
    setCargandoUnidad(true);
    setMensajeUnidad({
      tipo: "loading",
      texto: "🔍 Verificando malla oficial, tema y cupo del grado...",
    });
    try {
      const datosCupo = { nivel: unidadDatos.nivel, grado: unidadDatos.grado, asignatura: unidadDatos.asignatura, tema: temaUnidad };
      const cupo = await consultarCupoGrado(datosCupo);

      // El admin genera sin el aviso de tema ya trabajado (no tiene tope).
      const esAdmin = esUsuarioDocenteOS(auth.currentUser?.email);
      if (temaUnidad && !confirmarTemaRepetido && !esAdmin && cupo.estado !== "reintento") {
        const historial = await consultarTemaEnHistorial(temaUnidad);
        if (historial.existe) {
          setDialogoTema({
            abierto: true,
            contexto: "unidad",
            payload: {
              motivo: "tema_repetido_aviso",
              temaIngresado: temaUnidad,
              mensaje: `Ya trabajaste el tema «${temaUnidad}» antes. Puedes abrir esa planificación guardada o generar una nueva adaptada a este grado y grupo.`,
            },
          });
          setCargandoUnidad(false);
          setMensajeUnidad(null);
          return;
        }
      }

      if (cupo.estado === "bloqueado" && !usarCredito) {
        setDialogoTema({
          abierto: true,
          contexto: "unidad",
          payload: {
            motivo: "cupo_grado_ocupado",
            temaIngresado: temaUnidad,
            temaCupo: cupo.cupo?.tema || "",
            desbloqueoEn: cupo.desbloqueoEn ? cupo.desbloqueoEn.toISOString() : null,
            creditosDisponibles: cupo.creditosDisponibles,
            puedeCrearNuevoTema: true,
            mensaje: `Ya tienes un plan activo de ${unidadDatos.asignatura} en ${unidadDatos.grado}${cupo.cupo?.tema ? ` («${cupo.cupo.tema}»)` : ""}. Las secciones del grado comparten ese plan. El grado se libera al empezar la penúltima semana del plan; antes, con 1 crédito.`,
          },
        });
        setCargandoUnidad(false);
        setMensajeUnidad(null);
        return;
      }

      const reserva = await reservarCupoGrado({
        ...datosCupo,
        seccion: unidadDatos.seccion,
        fechaInicio: unidadDatos.fechaInicio,
        numSemanas: unidadDatos.numSemanas,
        usarCredito,
      });
      if (temaUnidad) await registrarTemaEnHistorial(temaUnidad);
      // Indicadores ya trabajados en planes anteriores del mismo grado +
      // asignatura → se muestran TACHADOS en el nuevo plan (el docente igual
      // puede re-elegirlos). No es fatal si falla la lectura del historial.
      let indicadoresTrabajadosAntes = [];
      try {
        indicadoresTrabajadosAntes = await obtenerIndicadoresTrabajadosPrevios(
          unidadDatos.grado, unidadDatos.asignatura,
        );
      } catch { /* sin historial, se genera sin tachados */ }
      // Indicadores (REFORZAR): el DIAGNÓSTICO de inicio de año (punto de partida,
      // nivel real del grupo) + Fase 9 (logro bajo el umbral en evaluaciones del
      // curso). El generador las mezcla al comprobar los códigos contra la malla.
      // Nunca bloquea; lo que falte lo ve el administrador en avisosDatosGrupo.
      const avisosDatosGrupo = [];
      let debilesDiag = [];
      let debilesEval = [];
      const { nivel, grado, asignatura } = unidadDatos;
      try {
        debilesEval = await obtenerIndicadoresDebiles(grado, asignatura, {
          nivel, onAviso: (aviso) => avisosDatosGrupo.push(aviso),
        });
        const diagnostico = await datosDiagnosticoParaGenerar({ nivel, grado, asignatura });
        debilesDiag = diagnostico.debiles;
        avisosDatosGrupo.push(...diagnostico.avisos);
      } catch (error) {
        avisosDatosGrupo.push(`Datos del grupo: no se pudieron leer (${error?.message || "error"}).`);
      }

      startGenerationJob({
        id: UNIDAD_JOB_ID,
        tipo: "unidad",
        titulo: temaUnidad || unidadDatos.titulo || "Unidad de aprendizaje",
        initialMessage: "✍️ Preparando la unidad con la malla oficial...",
        // Si una fase no sale, reintenta solo (hasta 2 vueltas, 30 s): lo ya
        // redactado queda en caché y no se repite.
        run: ({ setProgress }) => conReanudacion(() => generarUnidadAprendizaje({
          ...unidadDatos,
          indicadoresTrabajadosAntes,
          indicadoresDebilesDiagnostico: debilesDiag,
          indicadoresDebilesEvaluaciones: debilesEval,
          avisosDatosGrupo,
          // Rótulo del documento según el tipo elegido en la página
          // ("Unidad de Aprendizaje" o "Secuencia Didáctica"); mismo esquema
          tipoPlanificacion: depsRef.current.tipoPlanificacion || "Unidad de Aprendizaje",
          // Permiso del cupo: el gateway lo comprueba en cada lote
          cupoGeneracion: { planId: reserva.planId, clave: reserva.clave },
          onProgress: setProgress,
        }), { onAviso: setProgress }),
        onSuccess: (resultado) => guardarSesion("unidad:resultado", resultado),
      });
      setMensajeUnidad({ tipo: "loading", texto: "✍️ DocenteOS seguirá generando aunque cambies de módulo." });
    } catch (error) {
      setMensajeUnidad({ tipo: "error", texto: `❌ ${error.message}` });
      setCargandoUnidad(false);
    }
  };

  // Lo que se guarda de la unidad (crear o actualizar)
  const payloadDeUnidad = (u) => ({
    ...u,
    area: unidadDatos.area ?? u.area,
    grado: unidadDatos.grado ?? u.grado,
    metadatos: { ...u.metadatos, tema: u.metadatos?.titulo },
    ...(u.planMaestro ? { planMaestro: planMaestroParaGuardar(u.planMaestro) } : {}),
  });

  const manejarGuardarUnidad = async ({ cosecharActividades = false, comoNueva = false } = {}) => {
    const { cargarHistorial } = depsRef.current;
    if (!unidad) return;
    setGuardandoUnidad(true);
    // Unidad cargada (o ya guardada): se actualiza la MISMA planificación
    const destino = destinoGuardadoUnidad({ planCargadoId, comoNueva });
    if (destino.accion === "actualizar") {
      try {
        await actualizarUnidadGuardada(destino.id, payloadDeUnidad(unidad));
        await cargarHistorial({ mostrarMensajeRecuperacion: false });
        setMensajeUnidad({ tipo: "success", texto: "✅ Unidad actualizada (la misma planificación, sin crear una copia)" });
      } catch (error) {
        setMensajeUnidad({ tipo: "error", texto: `❌ ${error.message}` });
      } finally {
        setGuardandoUnidad(false);
        setTimeout(() => setMensajeUnidad(null), 5000);
      }
      return;
    }
    try {
      const payload = {
        ...unidad,
        area: unidadDatos.area ?? unidad.area,
        grado: unidadDatos.grado ?? unidad.grado,
        metadatos: { ...unidad.metadatos, tema: unidad.metadatos?.titulo },
        // Unidades generadas antes del arreglo: Firestore no admite listas anidadas.
        ...(unidad.planMaestro ? { planMaestro: planMaestroParaGuardar(unidad.planMaestro) } : {}),
      };
      const resultadoGuardado = await guardarPlanificacionConHilo(payload, { cosecharActividades });
      // Desde ahora «Guardar» actualiza esta planificación (no crea otra copia)
      if (resultadoGuardado?.id) setPlanCargadoId(String(resultadoGuardado.id));
      // Banco de Guías: con el mismo consentimiento del docente, cosecha las
      // fichas de la guía YA generada (si existe). No-fatal: nunca bloquea el
      // guardado. El banco empieza apagado al servir; esto solo llena la memoria.
      if (cosecharActividades && unidad.guiaMaestro?.fichas?.length) {
        cosecharGuia({ guia: unidad.guiaMaestro, consentimiento: true })
          .catch((e) => console.warn("[Guía] No se pudo cosechar la guía:", e));
      }
      EventTracker.track(LEARNING_EVENTS.PLANIFICACION_ACEPTADA, {
        agentId: AGENT_IDS.PLANIFICADOR,
        area:       unidadDatos.area ?? null,
        asignatura: unidadDatos.asignatura ?? null,
        grado:      unidadDatos.grado ?? null,
        tema:       unidad.metadatos?.titulo ?? unidadDatos.tema ?? null,
        metadata:   { tipo: "unidad" },
      });
      await cargarHistorial({ mostrarMensajeRecuperacion: false });
      const advertenciaUnidad = resultadoGuardado?.advertencias?.[0];
      setMensajeUnidad(advertenciaUnidad
        ? { tipo: "warning", texto: `✅ Unidad guardada · ⚠️ ${advertenciaUnidad}` }
        : { tipo: "success", texto: "✅ Unidad de aprendizaje guardada" });
    } catch (error) {
      setMensajeUnidad({ tipo: "error", texto: `❌ ${error.message}` });
    } finally {
      setGuardandoUnidad(false);
      setTimeout(() => setMensajeUnidad(null), 5000);
    }
  };

  const manejarDescargarUnidad = () => {
    if (!unidad) return;
    try {
      const logoUrl = `${window.location.origin}/logo-minerd.svg`;
      const html = formatearUnidadHTML(unidad, logoUrl, { pieAdmin: pieDeVersion(auth.currentUser?.email, unidad) });
      const iframe = document.createElement("iframe");
      iframe.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;visibility:hidden";
      document.body.appendChild(iframe);
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc) throw new Error("No se pudo preparar el documento");
      doc.open();
      doc.write(html);
      doc.close();
      iframe.contentWindow.focus();
      const dispararImpresion = () => {
        iframe.contentWindow?.print();
        setTimeout(() => { if (document.body.contains(iframe)) document.body.removeChild(iframe); }, 10000);
      };
      const imgs = Array.from(doc.querySelectorAll("img"));
      if (imgs.length === 0) {
        setTimeout(dispararImpresion, 300);
      } else {
        let pendientes = imgs.length;
        const onDone = () => { if (--pendientes === 0) dispararImpresion(); };
        imgs.forEach((img) => { img.onload = onDone; img.onerror = onDone; });
        setTimeout(dispararImpresion, 1800);
      }
      setMensajeUnidad({
        tipo: "info",
        texto: "🖨️ Se abrirá el diálogo de impresión → en 'Destino' elige 'Guardar como PDF' → clic en Guardar.",
      });
      setTimeout(() => setMensajeUnidad(null), 12000);
    } catch (error) {
      setMensajeUnidad({ tipo: "error", texto: `❌ ${error.message}` });
    }
  };

  const manejarVerUnidad = () => {
    if (!unidad) return;
    try {
      const logoUrl = `${window.location.origin}/logo-minerd.svg`;
      const html = formatearUnidadHTML(unidad, logoUrl, { pieAdmin: pieDeVersion(auth.currentUser?.email, unidad) });
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const win = window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      if (!win) {
        setMensajeUnidad({ tipo: "error", texto: "❌ Bloqueado por el navegador. Permite ventanas emergentes." });
      }
    } catch (error) {
      setMensajeUnidad({ tipo: "error", texto: `❌ ${error.message}` });
    }
  };

  // GUÍA DEL MAESTRO: desarrolla la planificación en un guion de aula completo.
  // Se GENERA con IA por lotes (una llamada por semana, con progreso) la primera
  // vez y se CACHEA en unidad.guiaMaestro para no volver a gastar IA al reabrirla.
  const abrirGuiaHTML = (guia) => {
    const logoUrl = `${window.location.origin}/logo-minerd.svg`;
    const html = formatearGuiaMaestroHTML(guia, logoUrl);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (!win) {
      setMensajeUnidad({ tipo: "error", texto: "❌ Bloqueado por el navegador. Permite ventanas emergentes." });
    }
  };

  const generarYAbrirGuia = async () => {
    setMensajeUnidad({ tipo: "loading", texto: "📖 Preparando la Guía del Maestro…" });
    try {
      const guia = await generarGuiaMaestro(unidad, {
        onProgreso: ({ clasesListas, totalClases }) => {
          setMensajeUnidad({
            tipo: "loading",
            texto: `📖 Generando la Guía del Maestro — clase ${Math.min(clasesListas + 1, totalClases)}/${totalClases}…`,
          });
        },
      });
      // Cachear en la unidad (sesión) para reaperturas sin gastar IA.
      setUnidad({ ...unidad, guiaMaestro: guia });
      setMensajeUnidad({ tipo: "success", texto: "✅ Guía del Maestro lista." });
      abrirGuiaHTML(guia);
    } catch (error) {
      setMensajeUnidad({ tipo: "error", texto: `❌ No se pudo generar la Guía: ${error.message}` });
    }
  };

  const manejarVerGuia = async () => {
    if (!unidad) return;
    // Caché: si ya se generó, ábrela al instante.
    if (unidad.guiaMaestro?.fichas?.length) {
      try { abrirGuiaHTML(unidad.guiaMaestro); } catch (error) {
        setMensajeUnidad({ tipo: "error", texto: `❌ ${error.message}` });
      }
      return;
    }
    await generarYAbrirGuia();
  };

  // Fuerza una guía NUEVA ignorando la caché (p. ej. tras cambiar el generador).
  const manejarRegenerarGuia = async () => {
    if (!unidad) return;
    await generarYAbrirGuia();
  };

  /**
   * «Ya la revisé» en una fase de base curricular. Con una planificación cargada se
   * guarda en ella al momento; sin guardar todavía, se guardará con la unidad.
   */
  const manejarRevisarFase = async (numeroFase) => {
    if (!unidad) return;
    const revisada = marcarFaseRevisada(unidad, numeroFase);
    setUnidad(revisada);
    if (!planCargadoId) return;
    try {
      await actualizarUnidadGuardada(planCargadoId, payloadDeUnidad(revisada));
      setMensajeUnidad({ tipo: "success", texto: `✅ Fase ${numeroFase} marcada como revisada en la unidad guardada` });
    } catch (error) {
      setMensajeUnidad({ tipo: "error", texto: `❌ No se pudo guardar la revisión: ${error.message}` });
    } finally {
      setTimeout(() => setMensajeUnidad(null), 5000);
    }
  };

  /**
   * «Regenerar esta fase» (fase de base curricular). Consume cupo normal del grado (o
   * 1 crédito si está ocupado, con la confirmación del docente); no regenera si alguna
   * clase de la fase ya se dio o tiene instrumentos aplicados; conserva claseId y fechas
   * y guarda en la MISMA planificación si la unidad está guardada.
   */
  const manejarRegenerarFase = async (numeroFase, { usarCredito = false } = {}) => {
    if (!unidad) return;
    const datosGen = datosGeneracionDe(unidad);
    if (!datosGen) {
      setRegeneracionFase({ fase: numeroFase, estado: "no_disponible", motivo: "Esta unidad se generó antes de que DocenteOS guardara sus datos de generación: no se puede regenerar una fase. Revísala a mano o genera la unidad de nuevo." });
      return;
    }
    setRegeneracionFase({ fase: numeroFase, estado: "trabajando", motivo: "" });
    try {
      if (planCargadoId) {
        const datosBloqueo = await datosBloqueoRegeneracion(planCargadoId);
        const bloqueo = bloqueoRegenerarFase({ unidad, numeroFase, planId: planCargadoId, ...datosBloqueo });
        if (bloqueo.bloqueada) {
          setRegeneracionFase({ fase: numeroFase, estado: "bloqueada", motivo: bloqueo.motivo });
          return;
        }
      }
      const datosCupo = { nivel: datosGen.nivel, grado: datosGen.grado, asignatura: datosGen.asignatura, tema: String(datosGen.tema || datosGen.titulo || "").trim() };
      const cupo = await consultarCupoGrado(datosCupo);
      if (cupo.estado === "bloqueado" && !usarCredito) {
        setRegeneracionFase({
          fase: numeroFase, estado: "credito", creditos: cupo.creditosDisponibles,
          motivo: `El cupo de ${datosGen.asignatura} en ${datosGen.grado} está ocupado${cupo.desbloqueoEn ? ` hasta el ${cupo.desbloqueoEn.toLocaleDateString("es-DO")}` : ""}: regenerar esta fase cuesta 1 crédito (tienes ${cupo.creditosDisponibles ?? 0}).`,
        });
        return;
      }
      const reserva = await reservarCupoGrado({ ...datosCupo, seccion: datosGen.seccion, fechaInicio: datosGen.fechaInicio, numSemanas: datosGen.numSemanas, usarCredito });
      const nueva = await regenerarFaseUnidad({
        unidad, numeroFase,
        cupoGeneracion: { planId: reserva.planId, clave: reserva.clave || claveCupoGrado(datosCupo) },
        onProgress: (texto) => setMensajeUnidad({ tipo: "loading", texto }),
      });
      setUnidad(nueva);
      if (planCargadoId) await actualizarUnidadGuardada(planCargadoId, payloadDeUnidad(nueva));
      const deIA = nueva.fasesSemanales.find((f) => String(f.numero) === String(numeroFase))?.origen?.tipo !== "base_curricular";
      setMensajeUnidad(deIA
        ? { tipo: "success", texto: `✅ Fase ${numeroFase} regenerada por la IA${planCargadoId ? " y guardada en la misma planificación" : ""}.` }
        : { tipo: "warning", texto: `⚠️ La IA tampoco pudo redactar la fase ${numeroFase} esta vez: sigue armada desde la malla oficial.` });
      setRegeneracionFase({ fase: null, estado: "", motivo: "" });
    } catch (error) {
      setMensajeUnidad(null);
      setRegeneracionFase({ fase: numeroFase, estado: "error", motivo: error?.message || String(error) });
    }
  };

  /** Unidad abierta desde el historial: queda ligada a su planificación. */
  const cargarUnidadGuardada = (contenido, planId) => {
    setUnidad(contenido);
    setPlanCargadoId(planId ? String(planId) : null);
  };

  const manejarNuevaUnidad = () => {
    clearGenerationJob(UNIDAD_JOB_ID);
    setUnidad(null);
    setPlanCargadoId(null);
    setMensajeUnidad(null);
    document.querySelector(".pd-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const manejarGenerarUnidad = () => generarUnidadConCupo();

  // Tras el aviso de tema ya trabajado: el docente decide generar uno nuevo.
  const manejarGenerarUnidadConfirmandoTema = () => generarUnidadConCupo({ confirmarTemaRepetido: true });

  // "Usar 1 crédito": libera el grado antes de tiempo. Mismo camino que la
  // generación normal (tachados, refuerzos, punto de partida y reanudación).
  const manejarGenerarUnidadForzado = () => generarUnidadConCupo({ usarCredito: true, confirmarTemaRepetido: true });

  const manejarAplicarAcciones = (accionesAplicar) => {
    if (!unidad || !Array.isArray(accionesAplicar) || accionesAplicar.length === 0) {
      return { ok: false, error: "No hay acciones para aplicar." };
    }
    let actual = unidad;
    let aplicadas = 0;
    let ultimoError = null;
    for (const accion of accionesAplicar) {
      const res = applyAuditAction(actual, accion);
      if (res.ok) { actual = res.unidad; aplicadas += 1; }
      else { ultimoError = res.error; }
    }
    if (aplicadas === 0) return { ok: false, error: ultimoError || "No se pudo aplicar la acción." };
    setUnidad(actual);
    setMensajeUnidad({
      tipo: "success",
      texto: `✅ ${aplicadas} mejora${aplicadas > 1 ? "s" : ""} aplicada${aplicadas > 1 ? "s" : ""}. Recuerda guardar la unidad.`,
    });
    return { ok: true, aplicadas, error: ultimoError };
  };

  return {
    syncDeps,
    unidadDatos, setUnidadDatos,
    unidad, setUnidad,
    planCargadoId, cargarUnidadGuardada, manejarRevisarFase,
    manejarRegenerarFase, regeneracionFase,
    cargandoUnidad, guardandoUnidad, mensajeUnidad, setMensajeUnidad,
    manejarGenerarUnidad, manejarGenerarUnidadForzado, manejarGenerarUnidadConfirmandoTema,
    manejarGuardarUnidad, manejarDescargarUnidad,
    manejarVerUnidad, manejarVerGuia, manejarRegenerarGuia, manejarNuevaUnidad, manejarAplicarAcciones,
  };
}
