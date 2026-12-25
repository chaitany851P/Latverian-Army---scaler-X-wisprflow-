const ink = "#103f35", cream = "#fff9e9", mango = "#ffb548", leaf = "#50c491";

export function Kirana() {
  return (
    <svg viewBox="0 0 510 340" className="w-full" aria-hidden="true" fill={cream} stroke={ink} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round">
      <circle cx="260" cy="181" r="156" fill="#f9df98" stroke="none" />
      <path d="M20 310H493M61 321H189M355 321H436" />
      <rect x="83" y="76" width="348" height="233" fill="#c4ead3" />
      <rect x="97" y="85" width="320" height="164" fill={ink} />
      {[0,1,2].map(row => <g key={row} transform={`translate(103 ${103+row*45})`}>
        {Array.from({length:12}, (_,i) => <g key={i} transform={`translate(${i*26} 0)`}>
          <rect y={i%3*3} width="21" height={37-i%3*3} rx={i%2*7} fill={[mango,leaf,cream,"#ec8260"][(i+row*2)%4]} />
          <path d="M4 16H17M4 22H11" strokeWidth="2" />
        </g>)}
        <path d="M-5 40H311" stroke={cream} strokeWidth="4" />
      </g>)}
      {Array.from({length:10},(_,i)=><path key={i} d={`M${80+35*i} 43h35L${66+38*(i+1)} 94v6a19 19 0 0 1-38 0v-6Z`} fill={i%2?cream:leaf} />)}
      <rect x="78" y="33" width="355" height="13" rx="5" fill={ink} />
      <path d="M66 94H446" />
      <path d="M173 247Q176 197 209 190L267 186Q304 194 307 247" fill={mango} />
      <path d="M211 185L237 214 269 185 259 178H224Z" />
      <path d="M207 144Q200 104 243 102Q285 103 276 147Z" fill={ink} />
      <path d="M213 143Q201 133 202 149Q202 157 213 158Q214 188 242 191Q268 190 270 157Q285 153 277 140L270 142L264 123Q249 135 217 130Z" fill="#e39866" />
      <path d="M217 132Q259 136 266 117M232 170Q240 162 248 170Q254 173 260 169Q256 181 242 175Q228 181 223 169Z" fill={ink} />
      <path d="M228 146v4M255 146v4M242 148l-3 11h5M239 217v28M198 222v23M279 218v27" />
      <rect x="76" y="241" width="363" height="68" fill={leaf}/>
      <rect x="65" y="236" width="383" height="12" rx="4"/>
      <rect x="221" y="258" width="116" height="40" rx="4" fill={cream}/>
      <text x="279" y="285" fontSize="21" fontWeight="800" textAnchor="middle" stroke="none" fill={ink}>MunimJi</text>
      <path d="M112 234l9-28h38l10 28Z" fill={cream}/><circle cx="140" cy="220" r="8"/>
      <path d="M97 189H182Q179 210 139 210T97 189Z" fill={mango}/>
      {[0,1,2].map(i=><g key={i} transform={`translate(${27+i*54} ${i===1?236:254})`}>
        <path d="M4 13Q27 -15 50 13" fill={cream}/>
        <path d={`M0 10Q27 17 54 10L49 21Q62 ${i===1?72:54} 49 ${i===1?73:55}H5Q-7 53 6 21Z`} fill={i===1?mango:cream}/>
        <path d="M27 42V23m0 11-7-6m7 11 7-6m-7-5 5-5" />
      </g>)}
      <path d="M335 236v-36h71v36M373 200v36" fill={cream}/>
      <path d="M358 214h30" />
      <path d="M452 284Q408 245 430 232Q450 234 452 284Q451 221 476 209Q490 240 452 284Q482 243 494 262Q490 278 452 284" fill={leaf}/>
      <path d="M430 279h45l-7 30h-31Z" fill="#ec8260"/>
      <path d="M314 132q0-18 18-18h127q18 0 18 18v34q0 18-18 18H347l-32 16 8-19q-9-4-9-15Z" fill={cream}/>
      {[6,14,24,11,34,47,23,13,27,37,18,9,18,8].map((h,i)=>
        <path key={i} d={`M${338+i*9} ${149-h/2}v${h}`} strokeWidth="5" stroke={i<9?ink:"#249568"}/>)}
    </svg>
  );
}
