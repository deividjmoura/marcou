import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks=vi.hoisted(()=>({backend:vi.fn(),configured:vi.fn(),upload:vi.fn(),remove:vi.fn()}));
vi.mock("@/server/social",()=>({backendDecision:mocks.backend}));
vi.mock("@/lib/env",()=>({isSupabaseConfigured:mocks.configured}));
vi.mock("@/server/media",()=>({uploadPostMedia:mocks.upload,removePostMedia:mocks.remove}));
import { savePostMediaAction,clearPostMediaAction } from "./actions";
const state={status:"idle" as const,message:""};
const form=()=>{ const data=new FormData();data.set("postId","draft");data.append("images",new File(["test"],"photo.png"));data.append("alt","Imagem completa");return data; };
beforeEach(()=>{vi.clearAllMocks();mocks.backend.mockReturnValue({enabled:true});mocks.configured.mockReturnValue(true);});
describe("post media actions",()=>{
  it("never mutates when feature/config is disabled",async()=>{
    mocks.backend.mockReturnValue({enabled:false});expect((await savePostMediaAction(state,form())).status).toBe("error");
    expect((await clearPostMediaAction(state,form())).status).toBe("error");expect(mocks.upload).not.toHaveBeenCalled();expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("returns success without pretending to publish the post",async()=>{
    mocks.upload.mockResolvedValue({approved:true,cleanupWarning:false});expect(await savePostMediaAction(state,form())).toMatchObject({status:"success",message:expect.stringContaining("ainda não foi publicado")});
  });
  it("reports cleanup warning separately",async()=>{
    mocks.upload.mockResolvedValue({approved:true,cleanupWarning:true});expect((await savePostMediaAction(state,form())).message).toContain("Limpeza");
  });
  it("returns held state without reflecting OCR text",async()=>{
    mocks.upload.mockResolvedValue({approved:false,reason:"contact_detected"});expect((await savePostMediaAction(state,form())).message).toContain("retida");
  });
  it("sanitizes raw upload and remove errors",async()=>{
    mocks.upload.mockRejectedValue(new Error("private details"));mocks.remove.mockRejectedValue(new Error("private details"));
    expect(JSON.stringify(await savePostMediaAction(state,form()))).not.toContain("private details");
    expect(await clearPostMediaAction(state,form())).toEqual({status:"error",message:"Não foi possível remover. Tente novamente."});
  });
  it("clears references with a successful action result",async()=>{
    mocks.remove.mockResolvedValue(undefined);expect((await clearPostMediaAction(state,form())).status).toBe("success");expect(mocks.remove).toHaveBeenCalledWith("draft");
  });
});
