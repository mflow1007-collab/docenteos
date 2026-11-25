import { useEffect } from 'react'

// «Ver» de Modo Aula: el instrumento que trae la planificación, solo lectura.
export default function VerInstrumento({ vista, subtitulo = '', onCerrar, onAplicar, onImprimir }) {
  useEffect(() => {
    const cerrar = (e) => { if (e.key === 'Escape') onCerrar() }
    window.addEventListener('keydown', cerrar)
    return () => window.removeEventListener('keydown', cerrar)
  }, [onCerrar])
  // Las casillas para marcar caben en el teléfono; una rúbrica con texto se desplaza
  const conTexto = (s) => s.columnas.length > 3 && s.filas.some((f) => f.celdas.slice(1).some(Boolean))
  const boton = { borderRadius:9, padding:'10px 14px', fontSize:13, fontWeight:900, cursor:'pointer' }
  const claro = { ...boton, background:'#fff', color:'#334155', border:'1px solid #cbd5e1' }
  return (
    <div role="dialog" aria-modal="true" aria-label={`Instrumento: ${vista.titulo}`} onClick={onCerrar}
      style={{ position:'fixed', inset:0, background:'rgba(15,23,42,.55)', zIndex:240, display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:980, maxHeight:'90vh', display:'flex', flexDirection:'column', overflow:'hidden', boxShadow:'0 24px 64px rgba(0,0,0,.25)' }}>
        <div style={{ padding:'18px 20px', borderBottom:'1px solid #e5e7eb', display:'flex', justifyContent:'space-between', gap:14 }}>
          <div style={{ minWidth:0 }}>
            <h3 style={{ margin:0, color:'#0f172a', fontSize:19, lineHeight:1.25 }}>{vista.titulo}</h3>
            {subtitulo && <div style={{ fontSize:12.5, color:'#475569', marginTop:4 }}>{subtitulo}</div>}
          </div>
          <button type="button" autoFocus onClick={onCerrar} aria-label="Cerrar" style={{ ...claro, padding:0, width:36, height:36, fontSize:22, lineHeight:1, flexShrink:0 }}>×</button>
        </div>
        <div style={{ padding:'16px 20px', overflow:'auto' }}>
          {vista.aviso && <div role="status" style={{ background:'#fffbeb', border:'1px solid #fcd34d', color:'#92400e', borderRadius:10, padding:'10px 12px', fontSize:13, fontWeight:700, marginBottom:12 }}>{vista.aviso}</div>}
          {vista.secciones.map((s) => (
            <section key={s.titulo} style={{ marginBottom:20 }}>
              <h4 style={{ margin:'0 0 6px', color:'#1d4ed8', fontSize:15 }}>{s.titulo}</h4>
              {s.filas.some((f) => f.deLaClase) && <p style={{ margin:'0 0 6px', fontSize:12, color:'#4338ca', fontWeight:700 }}>Con línea morada: los criterios de esta clase.</p>}
              <div style={{ overflowX:'auto' }}>
                <table style={{ width:'100%', borderCollapse:'collapse', fontSize:13, minWidth: conTexto(s) ? 620 : 0 }}>
                  <thead><tr>{s.columnas.map((c) => <th key={c} style={{ border:'1px solid #cbd5e1', background:'#eef2ff', padding:8, textAlign:'left' }}>{c}</th>)}</tr></thead>
                  <tbody>
                    {s.filas.map((f, i) => (
                      <tr key={i}>
                        {f.celdas.map((c, j) => (
                          <td key={j} style={{ border:'1px solid #cbd5e1', borderLeft: j === 0 && f.deLaClase ? '4px solid #4f46e5' : '1px solid #cbd5e1', padding:8, verticalAlign:'top', color:'#0f172a' }}>
                            {c}
                            {j === 0 && f.nota && <small style={{ display:'block', color:'#64748b', marginTop:3 }}>{f.nota}</small>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
        <div style={{ padding:'14px 20px', borderTop:'1px solid #e5e7eb', display:'flex', justifyContent:'flex-end', gap:10, flexWrap:'wrap' }}>
          <button type="button" onClick={onCerrar} style={claro}>Cerrar</button>
          {vista.secciones.length > 0 && <button type="button" onClick={onImprimir} style={claro}>Imprimir</button>}
          <button type="button" onClick={onAplicar} style={{ ...boton, background:'linear-gradient(135deg,#4f46e5,#7c3aed)', color:'#fff', border:0 }}>Aplicar</button>
        </div>
      </div>
    </div>
  )
}
