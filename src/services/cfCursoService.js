/**
 * Datos para calcular la C.F. de las tarjetas de curso (Inicio, Cursos) con el
 * MISMO cálculo que Mi Registro y el informe a la familia (cfDelRegistro): malla
 * del curso, notas por indicador, instrumentos y resultados. Solo lee.
 * Un curso cuyos datos no se pueden leer vuelve con `error` (nunca un número viejo).
 */
import { obtenerInstrumentosFirestore, obtenerRegistroAspectos, obtenerRegistroNotas } from "../firebase.js";
import { obtenerCompetenciasMallaCurso } from "./mallaCursoService.js";
import { obtenerResultadosCursos } from "./avanceCurricularService.js";

const leerOk = async (promesa, que) => {
  const r = await promesa;
  if (r?.success === false) throw new Error(`no se pudo leer ${que}`);
  return r?.data || [];
};

/** @returns {Promise<Object<string, {indicadores?: object, error?: string}>>} por id de curso */
export const cargarIndicadoresCursos = async (cursos = []) => {
  const ids = cursos.map((c) => String(c.id));
  let instrumentos;
  let resultados;
  try {
    [instrumentos, resultados] = await Promise.all([
      leerOk(obtenerInstrumentosFirestore(), "los instrumentos"),
      obtenerResultadosCursos(ids),
    ]);
  } catch (error) {
    return Object.fromEntries(ids.map((id) => [id, { error: error?.message || "error de lectura" }]));
  }
  const pares = await Promise.all(cursos.map(async (curso) => {
    const id = String(curso.id);
    try {
      const [aspectos, notas, malla] = await Promise.all([
        leerOk(obtenerRegistroAspectos(id), "el registro por indicador"),
        leerOk(obtenerRegistroNotas(id), "las notas por indicador"),
        obtenerCompetenciasMallaCurso(curso),
      ]);
      return [id, {
        indicadores: {
          competencias: malla.competencias || [],
          aspectos,
          notas,
          instrumentos: instrumentos.filter((ins) => String(ins.cursoId || ins.vinculacion?.cursoId || "") === id),
          resultados: resultados[id] || [],
          nivel: curso.nivel || "Secundaria",
          area: curso.area || curso.asignatura || "",
        },
      }];
    } catch (error) {
      return [id, { error: error?.message || "error de lectura" }];
    }
  }));
  return Object.fromEntries(pares);
};
