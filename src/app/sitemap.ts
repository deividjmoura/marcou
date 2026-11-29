import type {MetadataRoute} from "next";
import {getPublicSiteUrl,isPublicIndexingAllowed} from "@/lib/site-url";
/** Perfis dinâmicos ficam fora até haver fonte pública paginada e cacheada. */
export default function sitemap():MetadataRoute.Sitemap{
if(!isPublicIndexingAllowed())return [];
const base=getPublicSiteUrl();
return ["/","/termos","/privacidade","/diretrizes-da-comunidade","/politica-de-conteudo-e-avaliacoes","/documentos"].map(path=>({url:`${base}${path}`,changeFrequency:path==="/"?"monthly":"yearly",priority:path==="/" ? 1:0.3}));
}
