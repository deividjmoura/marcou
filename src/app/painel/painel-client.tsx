"use client";

import Link from "next/link";
import { logoutAction } from "../(auth)/actions";
import { NotificationPreferencesForm } from "@/components/notification-preferences-form";
import type { ResolvedNotificationPreference } from "@/domain/notifications/preferences";

import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import {
  deleteExceptionAction,
  deleteRuleAction,
  deleteServiceAreaAction,
  saveExceptionAction,
  saveProviderAction,
  saveProviderAvatarAction,
  saveProviderCoverAction,
  saveRuleAction,
  saveServiceAction,
  saveServiceAreaAction,
  suggestServiceCategoryAction,
  toggleServiceAction,
  type PainelActionState,
} from "./actions";
import { serviceFormTarget, shouldCloseServiceModal } from "./service-form-state";
import type {
  AvailabilityExceptionRow,
  AvailabilityRuleRow,
  Provider,
  Service,
} from "@/server/bookings";
import { formatCents } from "@/lib/format";
import { ProviderAvatar } from "@/components/provider-avatar";
import {
  BRAZIL_STATE_CODES,
  DEFAULT_SERVICE_CATEGORY_ID,
  DELIVERY_MODES,
  DELIVERY_MODE_LABELS,
  formatServiceArea,
  serviceCategoryLabels,
  type CategorySuggestion,
  type ProviderServiceArea,
  type ServiceCategory,
} from "@/domain/discovery/discovery";

const WEEKDAYS = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
];

function Alert({ state }: { state: PainelActionState }) {
  if (state.error) return <p className="alert alert-error" role="alert">{state.error}</p>;
  if (state.success) return <p className="alert alert-success" role="status">{state.success}</p>;
  return null;
}

function ServiceAreaDeleteForm({
  areaId,
  disabled,
}: {
  areaId: string;
  disabled: boolean;
}) {
  const [state, action, pending] = useActionState(deleteServiceAreaAction, {});

  return (
    <form action={action} className="inline-action-form area-delete-form">
      <Alert state={state} />
      <input type="hidden" name="areaId" value={areaId} />
      <button
        type="submit"
        className="btn btn-small btn-ghost"
        disabled={disabled || pending}
        title={
          disabled
            ? "Retire primeiro a modalidade no local do cliente dos serviços."
            : undefined
        }
      >
        {pending ? "Removendo..." : "Remover"}
      </button>
    </form>
  );
}

function ServiceToggleForm({ service }: { service: Service }) {
  const [state, action, pending] = useActionState(toggleServiceAction, {});

  return (
    <form action={action} className="inline-action-form">
      <Alert state={state} />
      <input type="hidden" name="serviceId" value={service.id} />
      <input
        type="hidden"
        name="isActive"
        value={service.is_active ? "false" : "true"}
      />
      <button
        type="submit"
        className="btn btn-small btn-ghost"
        disabled={pending}
      >
        {pending
          ? service.is_active
            ? "Desativando..."
            : "Ativando..."
          : service.is_active
            ? "Desativar"
            : "Ativar"}
      </button>
    </form>
  );
}

function ProviderAvatarForm({ provider }: { provider: Provider }) {
  const [state, action, pending] = useActionState(saveProviderAvatarAction, {});
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  return (
    <form action={action} className="card form-stack provider-avatar-form">
      <h2>Foto do profissional</h2>
      <ProviderAvatar
        src={preview ?? provider.avatar_url}
        name={provider.display_name}
        className="provider-avatar-panel"
      />
      <p className="muted small">
        Essa foto aparece na página pública do seu negócio. Use uma imagem sua ou
        autorizada por você.
      </p>
      <label className="field">
        <span>Escolher foto</span>
        <input
          type="file"
          name="avatar"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            const nextFile = event.currentTarget.files?.[0] ?? null;
            setFile(nextFile);
            setPreview(nextFile ? URL.createObjectURL(nextFile) : null);
          }}
        />
        <span className="muted small">
          JPEG, PNG ou WebP · até 5 MB · validação repetida no servidor.
        </span>
      </label>
      <Alert state={state} />
      <div className="item-actions">
        <button type="submit" className="btn" disabled={pending || !file}>
          {pending ? "Salvando foto..." : "Salvar foto"}
        </button>
        {provider.avatar_path ? (
          <button
            type="submit"
            name="intent"
            value="remove"
            className="btn btn-ghost"
            disabled={pending}
            onClick={() => { setFile(null); setPreview(null); }}
            formNoValidate
          >
            {pending ? "Aguarde..." : "Remover foto"}
          </button>
        ) : null}
      </div>
    </form>
  );
}

function ProviderCoverForm({ provider }: { provider: Provider }) {
  const [state, action, pending] = useActionState(saveProviderCoverAction, {});
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  return (
    <form action={action} className="card form-stack provider-cover-form">
      <h2>Capa do negócio</h2>
      {preview || provider.cover_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- preview local ou variante otimizada do Storage
        <img
          className="provider-cover-preview"
          src={preview ?? provider.cover_url ?? ""}
          alt={`Capa de ${provider.display_name}`}
        />
      ) : (
        <div className="provider-cover-placeholder" aria-hidden="true" />
      )}
      <p className="muted small">
        A capa aparece no topo da página pública do seu negócio. Use uma imagem
        sua ou autorizada por você.
      </p>
      <label className="field">
        <span>Escolher capa</span>
        <input
          type="file"
          name="cover"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            const nextFile = event.currentTarget.files?.[0] ?? null;
            setFile(nextFile);
            setPreview(nextFile ? URL.createObjectURL(nextFile) : null);
          }}
        />
        <span className="muted small">
          JPEG, PNG ou WebP · até 5 MB · validação repetida no servidor.
        </span>
      </label>
      <Alert state={state} />
      <div className="item-actions">
        <button type="submit" className="btn" disabled={pending || !file}>
          {pending ? "Salvando capa..." : "Salvar capa"}
        </button>
        {provider.cover_path ? (
          <button
            type="submit"
            name="intent"
            value="remove"
            className="btn btn-ghost"
            disabled={pending}
            onClick={() => {
              setFile(null);
              setPreview(null);
            }}
            formNoValidate
          >
            {pending ? "Aguarde..." : "Remover capa"}
          </button>
        ) : null}
      </div>
    </form>
  );
}

export function ProviderForm({ provider }: { provider: Provider | null }) {
  const [state, action, pending] = useActionState(saveProviderAction, {});

  return (
    <>
    <form action={action} className="card form-stack">
      <h2>{provider ? "Dados do negócio" : "Seu negócio"}</h2>

      <Alert state={state} />

      <label className="field">
        <span>Endereço da página</span>
        <div className="input-affix">
          <span>/p/</span>
          <input
            type="text"
            name="slug"
            required
            minLength={3}
            maxLength={48}
            pattern="^[a-z0-9]+([a-z0-9-]*[a-z0-9])?$"
            defaultValue={provider?.slug ?? ""}
            onChange={(event) => {
              event.currentTarget.value = event.currentTarget.value.toLowerCase();
            }}
            placeholder="exemplo: studio-ana"
            autoComplete="off"
            aria-describedby="provider-slug-help"
          />
        </div>
        <span id="provider-slug-help" className="muted small">
          Use letras minúsculas, números e hífens. Alterar o endereço muda o link público.
        </span>
      </label>

      <label className="field">
        <span>Nome do negócio</span>
        <input
          type="text"
          name="displayName"
          required
          maxLength={80}
          defaultValue={provider?.display_name ?? ""}
        />
      </label>

      <label className="field">
        <span>Frase de impacto (opcional)</span>
        <textarea
          name="description"
          rows={3}
          maxLength={180}
          defaultValue={provider?.description ?? ""}
          placeholder="Ex.: Realçando sua beleza com cuidado e dedicação."
        />
        <span className="muted small">
          Uma frase curta para apresentar seu negócio na página de agendamento.
        </span>
      </label>

      <label className="field">
        <span>Prazo da reserva temporária (minutos)</span>
        <input
          type="number"
          name="bookingHoldMinutes"
          min={5}
          max={1440}
          required
          defaultValue={provider?.booking_hold_minutes ?? 30}
        />
      </label>

      <label className="checkbox">
        <input
          type="checkbox"
          name="isPublished"
          defaultChecked={provider?.is_published ?? false}
        />
        <span>Página pública visível para agendamentos</span>
      </label>

      <button type="submit" className="btn" disabled={pending}>
        {pending ? "Salvando..." : provider ? "Salvar alterações" : "Criar negócio"}
      </button>
    </form>
    {provider ? <ProviderAvatarForm provider={provider} /> : null}
    {provider ? <ProviderCoverForm provider={provider} /> : null}
    {provider ? (
      <section className="card form-stack">
        <div>
          <span className="eyebrow">PRIVACIDADE E ENCERRAMENTO</span>
          <h3>Encerrar estabelecimento ou conta</h3>
          <p className="muted small">
            Para encerrar definitivamente este estabelecimento (cancelando
            agendamentos futuros e removendo mídias) ou excluir sua conta
            pessoal nos termos da LGPD, acesse a área de privacidade da sua
            conta.
          </p>
        </div>
        <div>
          <Link className="btn btn-ghost" href="/minha-conta#privacy-danger-zone-title">
            Gerenciar encerramento em Minha conta
          </Link>
        </div>
      </section>
    ) : null}
    </>
  );
}

export function ServicesManager({
  services,
  categories,
  discoveryEnabled,
  hasServiceAreas,
}: {
  services: Service[];
  categories: ServiceCategory[];
  discoveryEnabled: boolean;
  hasServiceAreas: boolean;
}) {
  const [state, setState] = useState<PainelActionState>({});
  const [editing, setEditing] = useState<Service | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const categoryLabels = serviceCategoryLabels(categories);
  const formTarget = serviceFormTarget(editing?.id ?? null, state.savedServiceId ?? null);
  const isEditing = formTarget.intent === "update";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      openerRef.current?.focus();
    }
  }, [open]);

  function closeModal() {
    if (pending) return;
    setOpen(false);
    setEditing(null);
    setState({});
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        const result = await saveServiceAction({}, formData);
        setState(result);
        if (shouldCloseServiceModal(result)) {
          setOpen(false);
          setEditing(null);
        }
      } catch {
        setState({ error: "Não foi possível salvar o serviço. Tente novamente." });
      }
    });
  }

  return (
    <section className="card">
      <div className="card-heading">
        <h2>Serviços</h2>
        <button
          type="button"
          className="btn btn-ghost"
          aria-haspopup="dialog"
          aria-controls="service-modal"
          onClick={(event) => {
            openerRef.current = event.currentTarget;
            setEditing(null);
            setState({});
            setOpen(true);
          }}
        >
          Novo serviço
        </button>
      </div>

      {services.length === 0 ? (
        <p className="muted">Nenhum serviço cadastrado.</p>
      ) : (
        <ul className="item-list">
          {services.map((service) => (
            <li key={service.id} className="item-row service-item-row">
              {service.image_url ? (
                <img className="service-image-thumb" src={service.image_url} alt={`${service.name} — imagem do serviço`} loading="lazy" />
              ) : (
                <span className="service-image-thumb service-image-placeholder" aria-hidden="true">✦</span>
              )}
              <div>
                <strong>{service.name}</strong>
                <span className="muted small">
                  {service.duration_minutes} min · {formatCents(service.price_cents)}{" "}
                  · sinal {formatCents(service.deposit_cents)} · intervalo{" "}
                  {service.buffer_minutes} min
                </span>
                {discoveryEnabled ? (
                  <span className="muted small service-discovery-summary">
                    {categoryLabels.get(service.category_id) ?? "Categoria indisponível"}
                    {" · "}
                    {service.delivery_modes
                      .map((mode) => DELIVERY_MODE_LABELS[mode])
                      .join(" · ")}
                  </span>
                ) : null}
              </div>
              <div className="item-actions">
                <span className={service.is_active ? "tag tag-on" : "tag tag-off"}>
                  {service.is_active ? "Ativo" : "Inativo"}
                </span>
                <button
                  type="button"
                  className="btn btn-small"
                  aria-haspopup="dialog"
                  aria-controls="service-modal"
                  onClick={(event) => {
                    openerRef.current = event.currentTarget;
                    setEditing(service);
                    setState({});
                    setOpen(true);
                  }}
                >
                  Editar
                </button>
                <ServiceToggleForm service={service} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <dialog
        ref={dialogRef}
        id="service-modal"
        className="service-modal"
        aria-labelledby="service-modal-title"
        onCancel={(event) => {
          event.preventDefault();
          closeModal();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeModal();
        }}
        onClose={() => {
          if (open) {
            setOpen(false);
            setEditing(null);
          }
        }}
      >
        {open ? (
          <div className="service-modal-shell">
            <header className="service-modal-header">
              <div>
                <span className="eyebrow">{isEditing ? "EDITANDO SERVIÇO" : "NOVO SERVIÇO"}</span>
                <h3 id="service-modal-title">
                  {isEditing ? "Editar serviço" : "Novo serviço"}
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                aria-label="Fechar modal de serviço"
                disabled={pending}
                onClick={closeModal}
              >
                Fechar
              </button>
            </header>

            <div className="service-modal-body">
              <form
                id="service-form"
                noValidate
                onSubmit={handleSubmit}
                className="form-stack service-modal-form"
              >
                <Alert state={state} />

                <input type="hidden" name="intent" value={formTarget.intent} />
                {formTarget.serviceId ? (
                  <input type="hidden" name="serviceId" value={formTarget.serviceId} />
                ) : null}

                {editing?.image_url ? (
                  <img
                    className="service-image-preview"
                    src={editing.image_url}
                    alt={`${editing.name} — imagem atual do serviço`}
                  />
                ) : null}
                <label className="field">
                  <span>
                    {isEditing
                      ? "Imagem do serviço (opcional — JPEG, PNG ou WebP · até 5 MB)"
                      : "Imagem do serviço (obrigatória — JPEG, PNG ou WebP · até 5 MB)"}
                  </span>
                  <input
                    type="file"
                    name="image"
                    accept="image/jpeg,image/png,image/webp"
                    required={!isEditing}
                  />
                  <span className="muted small">
                    {isEditing
                      ? "Substitua a imagem atual. Arquivos são validados novamente no servidor."
                      : "Novos serviços exigem uma imagem, validada no servidor (#52/#84)."}
                  </span>
                </label>
                {editing?.image_path ? (
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      name="removeImage"
                      value="true"
                      disabled={Boolean(editing.requires_image)}
                    />
                    <span>Remover imagem atual</span>
                  </label>
                ) : null}
                {editing?.requires_image ? (
                  <span className="muted small">
                    A imagem não pode ser removida: novos serviços exigem imagem.
                  </span>
                ) : null}
                <label className="field">
                  <span>Nome</span>
                  <input
                    type="text"
                    name="name"
                    required
                    maxLength={120}
                    defaultValue={editing?.name ?? ""}
                  />
                </label>
                <label className="field">
                  <span>Descrição</span>
                  <textarea
                    name="description"
                    maxLength={500}
                    rows={2}
                    defaultValue={editing?.description ?? ""}
                  />
                </label>

                {discoveryEnabled ? (
                  <>
                    <label className="field">
                      <span>Categoria</span>
                      <select
                        name="categoryId"
                        required
                        defaultValue={editing?.category_id ?? DEFAULT_SERVICE_CATEGORY_ID}
                      >
                        {editing && !categoryLabels.has(editing.category_id) ? (
                          <option value={editing.category_id}>
                            Categoria anterior (fora do catálogo atual)
                          </option>
                        ) : null}
                        {categories.map((category) => (
                          <option key={category.id} value={category.id}>
                            {categoryLabels.get(category.id) ?? category.name}
                          </option>
                        ))}
                      </select>
                      <span className="muted small">
                        A categoria é moderada e permanece estável nas reservas já criadas.
                      </span>
                    </label>

                    <fieldset className="field discovery-modes">
                      <legend>Modalidades de atendimento</legend>
                      <div className="checkbox-grid">
                        {DELIVERY_MODES.map((mode) => {
                          const customerLocationUnavailable =
                            mode === "customer_location" &&
                            !hasServiceAreas &&
                            !editing?.delivery_modes.includes("customer_location");
                          return (
                            <label className="checkbox" key={mode}>
                              <input
                                type="checkbox"
                                name="deliveryModes"
                                value={mode}
                                defaultChecked={
                                  editing
                                    ? editing.delivery_modes.includes(mode)
                                    : mode === "provider_location"
                                }
                                disabled={customerLocationUnavailable}
                              />
                              <span>{DELIVERY_MODE_LABELS[mode]}</span>
                            </label>
                          );
                        })}
                      </div>
                      {!hasServiceAreas ? (
                        <span className="muted small">
                          Cadastre uma área em Atendimento para habilitar o local do cliente.
                        </span>
                      ) : null}
                    </fieldset>
                  </>
                ) : null}

                <div className="field-grid">
                  <label className="field">
                    <span>Duração (min)</span>
                    <input
                      type="number"
                      name="durationMinutes"
                      min={5}
                      max={1440}
                      required
                      defaultValue={editing?.duration_minutes ?? 60}
                    />
                  </label>
                  <label className="field">
                    <span>Intervalo (min)</span>
                    <input
                      type="number"
                      name="bufferMinutes"
                      min={0}
                      max={480}
                      required
                      defaultValue={editing?.buffer_minutes ?? 0}
                    />
                  </label>
                  <label className="field">
                    <span>Preço (R$)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      name="price"
                      required
                      defaultValue={editing ? (editing.price_cents / 100).toFixed(2) : ""}
                    />
                  </label>
                  <label className="field">
                    <span>Sinal (R$)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      name="deposit"
                      placeholder="Vazio = sem sinal"
                      defaultValue={editing ? (editing.deposit_cents / 100).toFixed(2) : "0.00"}
                    />
                  </label>
                </div>
              </form>
            </div>

            <footer className="service-modal-footer">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={pending}
                onClick={closeModal}
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="service-form"
                className="btn"
                disabled={pending}
              >
                {pending ? "Salvando..." : isEditing ? "Salvar serviço" : "Adicionar serviço"}
              </button>
            </footer>
          </div>
        ) : null}
      </dialog>
    </section>
  );
}

export function AvailabilityManager({
  rules,
  exceptions,
}: {
  rules: AvailabilityRuleRow[];
  exceptions: AvailabilityExceptionRow[];
}) {
  const [ruleState, ruleAction, rulePending] = useActionState(saveRuleAction, {});
  const [ruleDeleteState, ruleDeleteFormAction, ruleDeletePending] = useActionState(
    deleteRuleAction,
    {},
  );
  const [exceptionState, exceptionAction, exceptionPending] = useActionState(
    saveExceptionAction,
    {},
  );
  const [exceptionDeleteState, exceptionDeleteFormAction, exceptionDeletePending] =
    useActionState(deleteExceptionAction, {});
  const [editingRule, setEditingRule] = useState<AvailabilityRuleRow | null>(null);


  return (
    <section className="card">
      <h2>Disponibilidade</h2>

      <div className="card-heading">
        <h3>Expediente semanal</h3>
        {editingRule ? (
          <button type="button" className="btn btn-small btn-ghost" onClick={() => setEditingRule(null)}>
            Cancelar edição
          </button>
        ) : null}
      </div>
      <Alert state={ruleDeleteState} />
      {rules.length === 0 ? (
        <p className="muted">Nenhum período configurado.</p>
      ) : (
        <ul className="item-list">
          {rules.map((rule) => (
            <li key={rule.id} className="item-row">
              <div>
                <strong>{WEEKDAYS[rule.day_of_week] ?? rule.day_of_week}</strong>
                <span className="muted small">
                  {rule.starts_at.slice(0, 5)} às {rule.ends_at.slice(0, 5)}
                  {rule.valid_from || rule.valid_until
                    ? ` · vigência ${rule.valid_from ?? "…"}–${rule.valid_until ?? "…"}`
                    : ""}
                </span>
              </div>
              <div className="item-actions">
                <button type="button" className="btn btn-small" onClick={() => setEditingRule(rule)}>
                  Editar
                </button>
                <form action={ruleDeleteFormAction}>
                  <input type="hidden" name="ruleId" value={rule.id} />
                  <button
                    type="submit"
                    className="btn btn-small btn-ghost"
                    disabled={ruleDeletePending}
                  >
                    Remover
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form
        key={editingRule?.id ?? "new-rule"}
        action={ruleAction}
        className="form-stack nested-form"
      >
        <Alert state={ruleState} />
        {editingRule ? <input type="hidden" name="ruleId" value={editingRule.id} /> : null}
        <div className="field-grid">
          <label className="field">
            <span>Dia da semana</span>
            <select name="dayOfWeek" defaultValue={String(editingRule?.day_of_week ?? 2)}>
              {WEEKDAYS.map((label, index) => (
                <option key={label} value={index}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Início</span>
            <input type="time" name="startsAt" required defaultValue={editingRule?.starts_at.slice(0, 5) ?? "09:00"} />
          </label>
          <label className="field">
            <span>Fim</span>
            <input type="time" name="endsAt" required defaultValue={editingRule?.ends_at.slice(0, 5) ?? "18:00"} />
          </label>
          <label className="field">
            <span>Válido a partir de</span>
            <input type="date" name="validFrom" defaultValue={editingRule?.valid_from ?? ""} />
          </label>
          <label className="field">
            <span>Válido até</span>
            <input type="date" name="validUntil" defaultValue={editingRule?.valid_until ?? ""} />
          </label>
        </div>
        <button type="submit" className="btn" disabled={rulePending}>
          {rulePending ? "Salvando..." : editingRule ? "Salvar alterações" : "Adicionar período"}
        </button>
        {editingRule ? (
          <button type="button" className="btn btn-ghost" onClick={() => setEditingRule(null)}>
            Cancelar
          </button>
        ) : null}
      </form>

      <h3>Exceções e bloqueios</h3>
      <Alert state={exceptionDeleteState} />
      {exceptions.length === 0 ? (
        <p className="muted">Nenhuma exceção.</p>
      ) : (
        <ul className="item-list">
          {exceptions.map((exception) => (
            <li key={exception.id} className="item-row">
              <div>
                <strong>
                  {exception.kind === "blocked" ? "Bloqueio" : "Horário especial"}
                </strong>
                <span className="muted small">
                  {exception.exception_date}
                  {exception.starts_at
                    ? ` · ${exception.starts_at.slice(0, 5)} às ${exception.ends_at?.slice(0, 5)}`
                    : ""}
                  {exception.note ? ` · ${exception.note}` : ""}
                </span>
              </div>
              <form action={exceptionDeleteFormAction}>
                <input type="hidden" name="exceptionId" value={exception.id} />
                <button
                  type="submit"
                  className="btn btn-small btn-ghost"
                  disabled={exceptionDeletePending}
                >
                  Remover
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <form action={exceptionAction} className="form-stack nested-form">
        <Alert state={exceptionState} />
        <div className="field-grid">
          <label className="field">
            <span>Data</span>
            <input type="date" name="date" required />
          </label>
          <label className="field">
            <span>Tipo</span>
            <select name="kind" defaultValue="blocked">
              <option value="blocked">Bloqueio do dia</option>
              <option value="custom_hours">Horário especial</option>
            </select>
          </label>
          <label className="field">
            <span>Início</span>
            <input type="time" name="startsAt" />
          </label>
          <label className="field">
            <span>Fim</span>
            <input type="time" name="endsAt" />
          </label>
          <label className="field">
            <span>Observação</span>
            <input type="text" name="note" maxLength={200} />
          </label>
        </div>
        <button type="submit" className="btn" disabled={exceptionPending}>
          {exceptionPending ? "Salvando..." : "Adicionar exceção"}
        </button>
      </form>
    </section>
  );
}

export function DiscoveryManager({
  areas,
  categories,
  suggestions,
  hasCustomerLocationService,
}: {
  areas: ProviderServiceArea[];
  categories: ServiceCategory[];
  suggestions: CategorySuggestion[];
  hasCustomerLocationService: boolean;
}) {
  const [areaState, areaAction, areaPending] = useActionState(
    saveServiceAreaAction,
    {},
  );
  const [suggestionState, suggestionAction, suggestionPending] = useActionState(
    suggestServiceCategoryAction,
    {},
  );
  const [precision, setPrecision] = useState<
    "city" | "neighborhood" | "radius"
  >("city");
  const categoryLabels = serviceCategoryLabels(categories);
  const protectsOnlyArea = hasCustomerLocationService && areas.length === 1;

  return (
    <div className="discovery-manager">
      <section className="card discovery-card">
        <div className="card-heading">
          <div>
            <h2>Áreas de atendimento</h2>
            <p className="muted small">
              Informe apenas cidade, bairro ou raio aproximado. Endereço exato não é publicado aqui.
            </p>
          </div>
        </div>

        {areas.length === 0 ? (
          <p className="muted">Nenhuma área cadastrada.</p>
        ) : (
          <ul className="item-list">
            {areas.map((area) => (
              <li className="item-row" key={area.id}>
                <div>
                  <strong>{formatServiceArea(area)}</strong>
                  <span className="muted small">
                    {area.precision === "city"
                      ? "Precisão de cidade"
                      : area.precision === "neighborhood"
                        ? "Precisão de bairro"
                        : "Raio aproximado"}
                  </span>
                </div>
                <ServiceAreaDeleteForm
                  areaId={area.id}
                  disabled={protectsOnlyArea}
                />
              </li>
            ))}
          </ul>
        )}

        {protectsOnlyArea ? (
          <p className="alert" role="status">
            Esta área está em uso por serviço no local do cliente. Altere a modalidade antes de removê-la.
          </p>
        ) : null}

        <form action={areaAction} className="form-stack nested-form">
          <h3>Adicionar área</h3>
          <Alert state={areaState} />
          <div className="field-grid">
            <label className="field">
              <span>UF</span>
              <select name="stateCode" defaultValue="SC" required>
                {BRAZIL_STATE_CODES.map((stateCode) => (
                  <option key={stateCode} value={stateCode}>
                    {stateCode}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Cidade</span>
              <input
                type="text"
                name="city"
                minLength={2}
                maxLength={80}
                autoComplete="address-level2"
                required
              />
            </label>
            <label className="field">
              <span>Precisão pública</span>
              <select
                name="precision"
                value={precision}
                onChange={(event) =>
                  setPrecision(
                    event.currentTarget.value as
                      | "city"
                      | "neighborhood"
                      | "radius",
                  )
                }
              >
                <option value="city">Cidade</option>
                <option value="neighborhood">Bairro</option>
                <option value="radius">Raio aproximado</option>
              </select>
            </label>
            {precision !== "city" ? (
              <label className="field">
                <span>
                  Bairro {precision === "radius" ? "(opcional)" : ""}
                </span>
                <input
                  type="text"
                  name="neighborhood"
                  minLength={2}
                  maxLength={80}
                  autoComplete="address-level3"
                  required={precision === "neighborhood"}
                />
              </label>
            ) : null}
            {precision === "radius" ? (
              <label className="field">
                <span>Raio aproximado (km)</span>
                <input
                  type="number"
                  name="radiusKm"
                  min={1}
                  max={200}
                  step="0.5"
                  required
                />
              </label>
            ) : null}
          </div>
          <button type="submit" className="btn" disabled={areaPending}>
            {areaPending ? "Adicionando..." : "Adicionar área"}
          </button>
        </form>
      </section>

      <section className="card discovery-card">
        <h2>Não encontrou uma categoria?</h2>
        <p className="muted small">
          Sugestões passam por moderação. Elas não entram no catálogo automaticamente.
        </p>

        {suggestions.length > 0 ? (
          <ul className="item-list compact-list">
            {suggestions.map((suggestion) => (
              <li className="item-row" key={suggestion.id}>
                <div>
                  <strong>{suggestion.proposed_name}</strong>
                  <span className="muted small">
                    {suggestion.status === "pending"
                      ? "Aguardando moderação"
                      : suggestion.status === "approved"
                        ? "Aprovada"
                        : "Não aprovada"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : null}

        <form action={suggestionAction} className="form-stack nested-form">
          <Alert state={suggestionState} />
          <label className="field">
            <span>Nome sugerido</span>
            <input type="text" name="proposedName" minLength={2} maxLength={80} required />
          </label>
          <label className="field">
            <span>Categoria principal (opcional)</span>
            <select name="proposedParentId" defaultValue="">
              <option value="">Sem categoria principal</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {categoryLabels.get(category.id) ?? category.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Quando ela deve ser usada?</span>
            <textarea name="rationale" minLength={8} maxLength={500} rows={3} required />
          </label>
          <button type="submit" className="btn" disabled={suggestionPending}>
            {suggestionPending ? "Enviando..." : "Enviar para moderação"}
          </button>
        </form>
      </section>
    </div>
  );
}

type ProviderPanelMenuProps = {
  provider: Provider;
  services: Service[];
  rules: AvailabilityRuleRow[];
  exceptions: AvailabilityExceptionRow[];
  discoveryEnabled: boolean;
  categories: ServiceCategory[];
  serviceAreas: ProviderServiceArea[];
  categorySuggestions: CategorySuggestion[];
  unreadCount: number;
  notificationPreferences: ResolvedNotificationPreference[];
  bookingsContent: ReactNode;
};

const BASE_PANEL_MENU_ITEMS = [
  { id: "bookings", label: "Agendamentos", description: "Sua agenda e reservas", icon: "ic-agenda" },
  { id: "business", label: "Meu negócio", description: "Informações e página pública", icon: "ic-local" },
  { id: "services", label: "Serviços", description: "Preços, duração e cadastro", icon: "ic-sacola" },
  { id: "availability", label: "Horários", description: "Expediente e exceções", icon: "ic-horario" },
  { id: "notifications", label: "Alertas", description: "Preferências de notificação", icon: "ic-notificacoes" },
] as const;

const DISCOVERY_MENU_ITEM = {
  id: "discovery",
  label: "Atendimento",
  description: "Modalidades, categorias e regiões",
  icon: "ic-buscar",
} as const;

export function ProviderPanelMenu({
  provider,
  services,
  rules,
  exceptions,
  discoveryEnabled,
  categories,
  serviceAreas,
  categorySuggestions,
  unreadCount,
  notificationPreferences,
  bookingsContent,
}: ProviderPanelMenuProps) {
  const [activeSection, setActiveSection] = useState<string>("bookings");
  const menuItems = discoveryEnabled
    ? [...BASE_PANEL_MENU_ITEMS, DISCOVERY_MENU_ITEM]
    : [...BASE_PANEL_MENU_ITEMS];
  const activeItem =
    menuItems.find((item) => item.id === activeSection) ?? menuItems[0];

  function renderSection() {
    if (activeSection === "business") return <ProviderForm provider={provider} />;
    if (activeSection === "services") {
      return (
        <ServicesManager
          services={services}
          categories={categories}
          discoveryEnabled={discoveryEnabled}
          hasServiceAreas={serviceAreas.length > 0}
        />
      );
    }
    if (activeSection === "availability") {
      return <AvailabilityManager rules={rules} exceptions={exceptions} />;
    }
    if (activeSection === "notifications") {
      return (
        <NotificationPreferencesForm
          audience="provider"
          initialPreferences={notificationPreferences}
          headingId="panel-notification-preferences"
        />
      );
    }
    if (activeSection === "discovery" && discoveryEnabled) {
      return (
        <DiscoveryManager
          areas={serviceAreas}
          categories={categories}
          suggestions={categorySuggestions}
          hasCustomerLocationService={services.some(
            (service) =>
              service.is_active &&
              service.delivery_modes.includes("customer_location"),
          )}
        />
      );
    }
    return bookingsContent;
  }

  return (
    <section className="provider-dashboard">
      <aside className="provider-sidebar" aria-label="Navegação do painel">
        <div className="provider-sidebar-brand">
          <span className="provider-sidebar-mark" aria-hidden="true">m.</span>
          <span><strong>Marcou</strong><small>PAINEL DO PRESTADOR</small></span>
        </div>

        <nav className="provider-sidebar-nav" aria-label="Seções do painel">
          <span className="provider-nav-caption">MENU PRINCIPAL</span>
          {menuItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`provider-nav-item ${activeSection === item.id ? "is-active" : ""}`}
              aria-current={activeSection === item.id ? "page" : undefined}
              onClick={() => setActiveSection(item.id)}
            >
              <svg className="provider-nav-icon" aria-hidden="true" viewBox="0 0 48 48">
                <use href={`/icons/navigation/sprite.svg#${item.icon}`} />
              </svg>
              <span><strong>{item.label}</strong><small>{item.description}</small></span>
            </button>
          ))}
        </nav>

        <div className="provider-sidebar-bottom">
          <Link className="provider-utility-link" href={`/p/${provider.slug}`} target="_blank">
            <span className="provider-utility-icon" aria-hidden="true">↗</span>
            <span><strong>Ver página pública</strong><small>Como seus clientes veem</small></span>
          </Link>
          <Link className="provider-utility-link" href="/perfil?next=%2Fpainel">
            <svg className="provider-nav-icon" aria-hidden="true" viewBox="0 0 48 48"><use href="/icons/navigation/sprite.svg#ic-perfil" /></svg>
            <span><strong>Meu perfil</strong><small>Dados da sua conta</small></span>
          </Link>
          <Link className="provider-utility-link" href="/notificacoes">
            <svg className="provider-nav-icon" aria-hidden="true" viewBox="0 0 48 48"><use href="/icons/navigation/sprite.svg#ic-notificacoes" /></svg>
            <span><strong>Notificações</strong><small>{unreadCount ? `${unreadCount} não lida(s)` : "Suas atualizações"}</small></span>
            {unreadCount > 0 ? <span className="provider-notification-count">{unreadCount > 9 ? "9+" : unreadCount}</span> : null}
          </Link>
          <form action={logoutAction} className="provider-sidebar-logout">
            <button type="submit" className="provider-logout-button">Sair da conta <span aria-hidden="true">↗</span></button>
          </form>
        </div>
      </aside>

      <div className="provider-dashboard-main">
        <header className="provider-dashboard-heading">
          <div>
            <span className="eyebrow">SEU ESPAÇO DE TRABALHO</span>
            <h2>{activeItem.label}</h2>
            <p>{activeItem.description}</p>
          </div>
          <Link className="provider-public-shortcut" href={`/p/${provider.slug}`} target="_blank">
            Visualizar página <span aria-hidden="true">↗</span>
          </Link>
        </header>
        <div className="provider-dashboard-content" key={activeSection}>
          {renderSection()}
        </div>
      </div>

      <nav className="provider-mobile-nav" aria-label="Navegação principal">
        {menuItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`provider-mobile-nav-item ${activeSection === item.id ? "is-active" : ""}`}
            aria-current={activeSection === item.id ? "page" : undefined}
            onClick={() => setActiveSection(item.id)}
          >
            <svg aria-hidden="true" viewBox="0 0 48 48"><use href={`/icons/navigation/sprite.svg#${item.icon}`} /></svg>
            <span>{item.id === "availability" ? "Horários" : item.id === "business" ? "Negócio" : item.label}</span>
          </button>
        ))}
      </nav>
    </section>
  );
}
