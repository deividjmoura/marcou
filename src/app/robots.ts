import type {MetadataRoute} from "next";
import {getPublicSiteUrl,isPublicIndexingAllowed} from "@/lib/site-url";
export default function robots():MetadataRoute.Robots{
if(!isPublicIndexingAllowed())return {rules:{userAgent:"*",disallow:"/"}};
const base=getPublicSiteUrl();
return {rules:{userAgent:"*",allow:"/",disallow:["/api/","/auth/","/inicio/","/painel/","/perfil/","/minha-conta/","/meus-agendamentos/","/notificacoes/","/reserva/","/redefinir-senha/","/consentimento/"]},sitemap:`${base}/sitemap.xml`,host:base};
}
