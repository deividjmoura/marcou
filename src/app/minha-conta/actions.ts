"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/env";
import { RATE_LIMIT_POLICIES, retryAfterMessage } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import {
  ACCOUNT_DELETE_CONFIRMATION,
  AccountDeletionError,
  PROVIDER_CLOSURE_CONFIRMATION,
  closeOwnedProvider,
  deleteOwnAccount,
} from "@/server/account-deletion";
import { enforceRateLimit } from "@/server/rate-limit";

export interface PrivacyActionState {
  error?: string;
  success?: string;
}

const SUPABASE_UNAVAILABLE_MESSAGE =
  "O Supabase não está configurado neste ambiente.";

export async function closeProviderFromAccountAction(
  _prev: PrivacyActionState,
  formData: FormData,
): Promise<PrivacyActionState> {
  if (!isSupabaseConfigured()) {
    return { error: SUPABASE_UNAVAILABLE_MESSAGE };
  }

  const confirmation = String(formData.get("confirmation") ?? "").trim();
  if (confirmation !== PROVIDER_CLOSURE_CONFIRMATION) {
    return {
      error: `Digite exatamente "${PROVIDER_CLOSURE_CONFIRMATION}" para confirmar o encerramento do estabelecimento.`,
    };
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data?.user?.id) {
    return { error: "Faça login novamente para continuar." };
  }

  const limit = await enforceRateLimit(RATE_LIMIT_POLICIES.accountDeletion, {
    identifier: data.user.id,
  });
  if (!limit.allowed) {
    return { error: retryAfterMessage(limit.retryAfterSeconds) };
  }

  try {
    const result = await closeOwnedProvider(data.user.id);
    revalidatePath("/minha-conta");
    revalidatePath("/painel");
    revalidatePath("/social", "layout");
    if (result.providerSlug) {
      revalidatePath(`/p/${result.providerSlug}`);
    }
    return {
      success:
        result.cancelledBookings > 0
          ? `Estabelecimento encerrado. ${result.cancelledBookings} reserva(s) futura(s) foram canceladas e os clientes avisados.`
          : "Estabelecimento encerrado com sucesso. Sua conta pessoal continua ativa.",
    };
  } catch (error) {
    if (error instanceof AccountDeletionError) {
      return { error: error.message };
    }
    return {
      error:
        "Não foi possível encerrar o estabelecimento agora. Tente novamente em instantes.",
    };
  }
}

export async function deleteAccountAction(
  _prev: PrivacyActionState,
  formData: FormData,
): Promise<PrivacyActionState> {
  if (!isSupabaseConfigured()) {
    return { error: SUPABASE_UNAVAILABLE_MESSAGE };
  }

  const confirmation = String(formData.get("confirmation") ?? "").trim();
  if (confirmation !== ACCOUNT_DELETE_CONFIRMATION) {
    return {
      error: `Digite exatamente "${ACCOUNT_DELETE_CONFIRMATION}" para confirmar a exclusão permanente da conta.`,
    };
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data?.user?.id) {
    return { error: "Faça login novamente para continuar." };
  }

  const limit = await enforceRateLimit(RATE_LIMIT_POLICIES.accountDeletion, {
    identifier: data.user.id,
  });
  if (!limit.allowed) {
    return { error: retryAfterMessage(limit.retryAfterSeconds) };
  }

  try {
    await deleteOwnAccount(data.user.id);
    await supabase.auth.signOut().catch(() => undefined);
  } catch (error) {
    if (error instanceof AccountDeletionError) {
      return { error: error.message };
    }
    return {
      error:
        "Não foi possível concluir a exclusão da conta agora. Tente novamente em instantes.",
    };
  }

  redirect("/login?conta=encerrada");
}
