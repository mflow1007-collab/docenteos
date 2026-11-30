import { normalizarHorarioCurso, crearHorarioPorJornada } from "./horarioCurso.js";
import { depurarDatosLegado, idEstudiante, idsAmbiguosEstudiante, idsLegadoEstudiante } from "./idEstudiante.js";
import { cfDelRegistro } from "../services/informesSeguimiento.js";

function enriquecerCursoInicial(curso, indice = 0) {
  const ahora = Date.now();
  const accesoSemilla = new Date(ahora - (indice * 24 * 60 * 60 * 1000)).toISOString();
  const estudiantesDetalle = Array.isArray(curso.estudiantesDetalle) ? curso.estudiantesDetalle : [];
  const jornadaTipo = curso.jornadaTipo || (curso.nivel === "Secundaria" ? "Secundaria" : "Primaria");
  const horario = normalizarHorarioCurso(curso.horario || crearHorarioPorJornada(jornadaTipo, curso.nivel));
  const resumenGrado = estudiantesDetalle.reduce(
    (acum, estudiante) => {
      if (estudiante.promedio >= 90) acum.excelente += 1;
      else if (estudiante.promedio >= 70) acum.bueno += 1;
      else if (estudiante.promedio >= 60) acum.regular += 1;
      else acum.riesgo += 1;
      return acum;
    },
    { excelente: 0, bueno: 0, regular: 0, riesgo: 0 }
  );

  return {
    ...curso,
    estudiantesDetalle,
    jornadaTipo,
    horario,
    resumenGrado,
    ultimoAcceso: curso.ultimoAcceso || curso.fechaUltimoAcceso || curso.ultimoUso || accesoSemilla,
  };
}

/**
 * Promedio de cada estudiante y del curso = su C.F., con el MISMO cálculo que Mi
 * Registro y el informe a la familia (cfDelRegistro: notas guardadas + C.F. desde
 * los indicadores, en los bloques del registro oficial). `datosCF` viene de
 * cargarIndicadoresCursos; si no se pudo leer, no hay número (nunca uno viejo).
 */
function aplicarRegistroACurso(curso, registro, datosCF = null) {
  const errorCF = !datosCF ? "sin datos para calcular la C.F." : datosCF.error || "";
  const indicadores = errorCF ? null : datosCF.indicadores;
  const estudiantesDetalle = (Array.isArray(curso.estudiantesDetalle) ? curso.estudiantesDetalle : []).map((estudiante, indice) => {
    if (!indicadores) return { ...estudiante, promedio: null };
    // Mismo ID que usa el Registro (regla única) y los mismos legados
    const ids = [idEstudiante(estudiante, indice), ...idsLegadoEstudiante(estudiante, indice, { cursoId: curso.id })];
    const { resultados } = depurarDatosLegado({ resultados: indicadores.resultados }, idsAmbiguosEstudiante(estudiante, indice));
    const cf = cfDelRegistro({ registroCalificaciones: registro, ids, indicadores: { ...indicadores, resultados } });
    return { ...estudiante, promedio: cf?.cf > 0 ? cf.cf : null };
  });
  const promedios = estudiantesDetalle.map((est) => est.promedio).filter((valor) => typeof valor === "number" && !Number.isNaN(valor));
  const promedio = promedios.length
    ? Math.round(promedios.reduce((total, valor) => total + valor, 0) / promedios.length)
    : null;

  return enriquecerCursoInicial({
    ...curso,
    estudiantesDetalle,
    estudiantes: estudiantesDetalle.length || curso.estudiantes,
    promedio,
    errorCF,
    resumenRegistro: registro?.resumenEvaluacionesInstrumentos || null,
  });
}

export { enriquecerCursoInicial, aplicarRegistroACurso };
