import React, { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Copy } from 'lucide-react';
import { ErrorNotice } from '../components/ErrorNotice';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { PLAN_LABELS, STATUS_LABELS, formatDateTime, fromDateInput } from '../lib/format';
import type { CreatedCompany, SubscriptionPlan, SubscriptionStatus } from '../lib/types';
import { PageHeader } from '../components/ui';

const TRIAL_DAYS = 30;

function inDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

interface FormState {
  companyName: string;
  adminFirstName: string;
  adminLastName: string;
  adminEmail: string;
  plan: SubscriptionPlan;
  status: SubscriptionStatus;
  seats: string;
  trialEndsAt: string;
  notes: string;
}

const EMPTY: FormState = {
  companyName: '',
  adminFirstName: '',
  adminLastName: '',
  adminEmail: '',
  plan: 'trial',
  status: 'trialing',
  seats: '',
  trialEndsAt: inDays(TRIAL_DAYS),
  notes: '',
};

// Création d'une entreprise cliente par l'équipe, en attendant l'inscription
// en ligne : l'entreprise, son abonnement, et son premier admin, qui reçoit
// une invitation pour choisir son mot de passe.
export function NewCompanyPage() {
  const { admin } = useAuth();
  const canCreate = admin?.role === 'owner' || admin?.role === 'admin';
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [created, setCreated] = useState<CreatedCompany | null>(null);

  const mutation = useMutation({
    mutationFn: api.createCompany,
    onSuccess: (result) => {
      setCreated(result);
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
  });

  if (!canCreate) return <Navigate to="/companies" replace />;

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    mutation.mutate({
      companyName: form.companyName.trim(),
      adminFirstName: form.adminFirstName.trim(),
      adminLastName: form.adminLastName.trim(),
      adminEmail: form.adminEmail.trim(),
      plan: form.plan,
      status: form.status,
      seats: form.seats === '' ? null : Number(form.seats),
      trialEndsAt: fromDateInput(form.trialEndsAt),
      notes: form.notes.trim() || null,
    });
  };

  const startOver = () => {
    setCreated(null);
    setForm({ ...EMPTY, trialEndsAt: inDays(TRIAL_DAYS) });
    mutation.reset();
  };

  return (
    <div>
      <Link to="/companies" className="back-link">
        <ArrowLeft size={15} />
        Entreprises
      </Link>
      <PageHeader
        title="Nouvelle entreprise"
        subtitle="Crée l’entreprise et son premier admin, qui choisit lui-même son mot de passe."
      />
      {created ? (
        <CreatedCard created={created} onStartOver={startOver} />
      ) : (
        <form className="form" onSubmit={submit}>
          <fieldset disabled={mutation.isPending}>
            <section className="card">
              <h2>Entreprise</h2>
              <label>
                Nom de l’entreprise
                <input
                  required
                  minLength={2}
                  maxLength={200}
                  value={form.companyName}
                  onChange={(e) => update('companyName', e.target.value)}
                  autoFocus
                />
              </label>
            </section>

            <section className="card">
              <h2>Premier admin</h2>
              <p className="muted small">
                Il gère ensuite tout lui-même dans l’espace manager : magasins, équipe, réglages.
              </p>
              <div className="form-row">
                <label>
                  Prénom
                  <input required maxLength={100} value={form.adminFirstName} onChange={(e) => update('adminFirstName', e.target.value)} />
                </label>
                <label>
                  Nom
                  <input required maxLength={100} value={form.adminLastName} onChange={(e) => update('adminLastName', e.target.value)} />
                </label>
              </div>
              <label>
                Email
                <input type="email" required value={form.adminEmail} onChange={(e) => update('adminEmail', e.target.value)} />
              </label>
            </section>

            <section className="card">
              <h2>Abonnement</h2>
              <div className="form-row">
                <label>
                  Formule
                  <select value={form.plan} onChange={(e) => update('plan', e.target.value as SubscriptionPlan)}>
                    {(Object.keys(PLAN_LABELS) as SubscriptionPlan[]).map((p) => (
                      <option key={p} value={p}>
                        {PLAN_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Statut
                  <select value={form.status} onChange={(e) => update('status', e.target.value as SubscriptionStatus)}>
                    {(['trialing', 'active', 'past_due', 'suspended', 'canceled'] as SubscriptionStatus[]).map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="form-row">
                <label>
                  Employés prévus
                  <input type="number" min={0} value={form.seats} onChange={(e) => update('seats', e.target.value)} placeholder="—" />
                </label>
                <label>
                  Fin d’essai
                  <input type="date" value={form.trialEndsAt} onChange={(e) => update('trialEndsAt', e.target.value)} />
                </label>
              </div>
              <label>
                Notes internes
                <textarea rows={3} maxLength={1000} value={form.notes} onChange={(e) => update('notes', e.target.value)} />
              </label>
            </section>
          </fieldset>
          <div className="form-actions">
            <ErrorNotice error={mutation.error} context="createCompany" />
            <button className="btn btn-primary" disabled={mutation.isPending}>
              {mutation.isPending ? 'Création…' : 'Créer l’entreprise'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function CreatedCard({ created, onStartOver }: { created: CreatedCompany; onStartOver: () => void }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!created.invitationLink) return;
    try {
      await navigator.clipboard.writeText(created.invitationLink);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="card">
      <h2>{created.company.name} est créée</h2>
      {created.invitationEmailSent ? (
        <p>
          Une invitation a été envoyée à <strong>{created.adminEmail}</strong>. Le lien est valable 7 jours.
        </p>
      ) : (
        <>
          <p>
            Aucun email n’a pu partir. Transmettez vous-même ce lien à <strong>{created.adminEmail}</strong> : il y
            choisira son mot de passe.
          </p>
          <div className="link-box">
            <span className="mono">{created.invitationLink}</span>
            <button type="button" className="btn btn-secondary" onClick={copy}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Copié' : 'Copier'}
            </button>
          </div>
          <p className="muted small">
            Valable jusqu’au {formatDateTime(created.invitationExpiresAt)}, une seule fois. Ne le partagez qu’avec cette
            personne : il donne accès au compte admin.
          </p>
        </>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-secondary" onClick={onStartOver}>
          Créer une autre entreprise
        </button>
        <Link className="btn btn-primary" to={`/companies/${created.company.id}`}>
          Voir l’entreprise
        </Link>
      </div>
    </section>
  );
}
