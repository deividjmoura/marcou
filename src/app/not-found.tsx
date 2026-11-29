import type {Metadata} from "next";
import Link from "next/link";
export const metadata:Metadata={title:"Página não encontrada — Marcou",description:"O endereço solicitado não existe no Marcou.",robots:{index:false,follow:false}};
export default function NotFound(){return <main className="page-shell page-error"><section className="error-card" aria-labelledby="not-found-title"><span className="eyebrow">404</span><h1 id="not-found-title">Esta página não existe</h1><p>O endereço pode estar incorreto, ter sido removido ou não estar mais ativo.</p><div className="error-actions"><Link href="/" className="btn">Voltar ao início</Link><Link href="/inicio" className="btn btn-ghost">Ir para minha área</Link></div></section></main>;}
