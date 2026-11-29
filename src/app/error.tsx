"use client";
import {useEffect} from "react";
import Link from "next/link";
interface Props{error:Error&{digest?:string};reset:()=>void}
export default function ErrorPage({error,reset}:Props){useEffect(()=>{console.error("[marcou] route-error",{digest:error.digest});},[error.digest]);return <main className="page-shell page-error" role="alert"><section className="error-card" aria-labelledby="error-title"><span className="eyebrow">Algo deu errado</span><h1 id="error-title">Não conseguimos carregar esta página</h1><p>Uma falha inesperada impediu a renderização. Você pode tentar novamente ou voltar ao início.</p>{error.digest?<p className="error-digest">Código do incidente: <code>{error.digest}</code></p>:null}<div className="error-actions"><button type="button" className="btn" onClick={reset}>Tentar novamente</button><Link href="/" className="btn btn-ghost">Voltar ao início</Link></div></section></main>;}
