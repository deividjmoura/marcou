"use client";

import { useActionState, useState } from "react";
import {
  closeProviderFromAccountAction,
  deleteAccountAction,
  type PrivacyActionState,
} from "./actions";

const ACCOUNT_DELETE_PHRASE = "EXCLUIR MINHA CONTA";
const PROVIDER_CLOSURE_PHRASE = "ENCERRAR ESTABELECIMENTO";

const initialState: PrivacyActionState = {};

export function PrivacyDangerZone({
  hasProvider,
  providerName,
}: {
  hasProvider: boolean;
  providerName?: string | null;
}) {
  const [providerText, setProviderText] = useState("");
  const [accountText, setAccountText] = useState("");

  const [providerState, providerAction, providerPending] = useActionState(
    closeProviderFromAccountAction,
    initialState,
  );
  const [accountState, accountAction, accountPending] = useActionState(
    deleteAccountAction,
    initialState,
  );

  return (
    <section
      className="card form-stack"
      aria-labelledby="privacy-danger-zone-title"
    >
      <div>
        <span className="eyebrow">PRIVACIDADE E LGPD</span>
        <h2 id="privacy-danger-zone-title">Encerramento de negócio e conta</h2>
        <p className="muted small">
          Você pode encerrar apenas o seu estabelecimento (mantendo sua conta de
          cliente) ou solicitar a exclusão definitiva de toda a sua conta e dos
          seus dados pessoais, nos termos da LGPD (Lei nº 13.709/2018).
        </p>
      </div>

      {hasProvider ? (
        <form action={providerAction} className="form-stack nested-form">
          <div>
            <h3>Encerrar estabelecimento{providerName ? ` (${providerName})` : ""}</h3>
            <p className="muted small">
              Remove sua página pública, serviços, horários, áreas de
              atendimento, publicações sociais e arquivos de mídia. Agendamentos
              futuros ativos são cancelados com aviso aos clientes; sua conta
              pessoal permanece ativa.
            </p>
          </div>

          {providerState.error ? (
            <p role="alert" className="alert alert-error">
              {providerState.error}
            </p>
          ) : null}
          {providerState.success ? (
            <p role="status" className="alert alert-success">
              {providerState.success}
            </p>
          ) : null}

          <label className="field">
            <span>
              Digite <strong>{PROVIDER_CLOSURE_PHRASE}</strong> para confirmar
            </span>
            <input
              type="text"
              name="confirmation"
              value={providerText}
              onChange={(event) => setProviderText(event.target.value)}
              placeholder={PROVIDER_CLOSURE_PHRASE}
              autoComplete="off"
              required
            />
          </label>

          <div>
            <button
              type="submit"
              className="btn btn-ghost"
              disabled={
                providerPending ||
                providerText.trim() !== PROVIDER_CLOSURE_PHRASE
              }
            >
              {providerPending
                ? "Encerrando estabelecimento..."
                : "Encerrar estabelecimento"}
            </button>
          </div>
        </form>
      ) : providerState.success ? (
        <p role="status" className="alert alert-success">
          {providerState.success}
        </p>
      ) : null}

      <form action={accountAction} className="form-stack nested-form">
        <div>
          <h3>Excluir minha conta permanentemente</h3>
          <p className="muted small">
            Remove seu acesso, perfil, preferências, interações sociais e, caso
            possua um estabelecimento, encerra-o junto com suas mídias. Reservas
            futuras ativas são canceladas e seus dados pessoais em reservas
            anteriores são anonimizados para preservar apenas o registro
            operacional da contraparte. Esta ação não pode ser desfeita.
          </p>
        </div>

        {accountState.error ? (
          <p role="alert" className="alert alert-error">
            {accountState.error}
          </p>
        ) : null}

        <label className="field">
          <span>
            Digite <strong>{ACCOUNT_DELETE_PHRASE}</strong> para confirmar
          </span>
          <input
            type="text"
            name="confirmation"
            value={accountText}
            onChange={(event) => setAccountText(event.target.value)}
            placeholder={ACCOUNT_DELETE_PHRASE}
            autoComplete="off"
            required
          />
        </label>

        <div>
          <button
            type="submit"
            className="btn btn-ghost"
            disabled={
              accountPending || accountText.trim() !== ACCOUNT_DELETE_PHRASE
            }
          >
            {accountPending
              ? "Excluindo conta..."
              : "Excluir minha conta permanentemente"}
          </button>
        </div>
      </form>
    </section>
  );
}
