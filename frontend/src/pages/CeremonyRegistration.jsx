
import { useState, useRef } from "react";
import html2canvas from "html2canvas";
import { Link } from "react-router-dom";
import {
  CheckCircle2,
  CalendarDays,
  MapPin,
  Clock3,
  ArrowLeft,
  Copy,
  Download,
} from "lucide-react";

import { submitCeremonyRegistration } from "../services/api";

export default function CeremonyRegistration() {
  const [form, setForm] = useState({
    full_name: "",
    email: "",
    phone: "",
    commune: "",
    organization: "",
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [otherOrganization, setOtherOrganization] = useState("");

  const ticketRef = useRef(null);

  function update(e) {
    setForm({
      ...form,
      [e.target.name]: e.target.value,
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    if (form.phone.length !== 10) {
      setError("Le numéro de téléphone doit contenir exactement 10 chiffres.");
      return;
    }

    if (
      form.organization === "Autre" &&
      !otherOrganization.trim()
    ) {
      setError("Merci de préciser votre organisation.");
      return;
    }

    setLoading(true);

    try {
      const payload = {
        ...form,
        organization:
          form.organization === "Autre"
            ? otherOrganization.trim()
            : form.organization,
      };

      const response = await submitCeremonyRegistration(payload);
      setResult(response.participant);
    } catch (err) {
      setError(
        err.message ||
          "Une erreur est survenue. Réessaie dans quelques instants."
      );
    } finally {
      setLoading(false);
    }
  }

  const qrUrl = result
    ? `https://quickchart.io/qr?size=260&margin=2&text=${encodeURIComponent(
        result.matricule
      )}`
    : "";

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(result.matricule);
      setError("");
    } catch {
      setError("Impossible de copier le matricule.");
    }
  }

  async function downloadTicket() {
    if (!ticketRef.current || !result) return;

    try {
      const canvas = await html2canvas(ticketRef.current, {
        scale: 3,
        backgroundColor: "#FFFFFF",
        useCORS: true,
      });

      const link = document.createElement("a");
      link.download = `Billet-${result.matricule}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    } catch (err) {
      console.error("Erreur de téléchargement du billet :", err);
      setError("Impossible de télécharger le billet. Réessaie.");
    }
  }

  return (
    <main className="ceremony-register-page">
      <div className="ceremony-register-wrap">
        <Link to="/" className="ceremony-back">
          <ArrowLeft size={16} />
          Retour au site
        </Link>

        <header className="ceremony-register-heading">
          <span className="ceremony-eyebrow">
            NOUROUL QUR’AN · MÉDITONS SUR LES VERSETS DU CORAN
          </span>

          <h1>Cérémonie de lancement</h1>

          <p>
            Rejoignez-nous pour célébrer le lancement
            du club Nouroul Qur’An.
          </p>

          <div className="ceremony-meta">
            <span>
              <CalendarDays size={17} />
              Samedi 19 décembre 2026
            </span>

            <span>
              <Clock3 size={17} />
              08h00 – 17h00
            </span>

            <span>
              <MapPin size={17} />
              Mosquée Firad — Angré, Abidjan
            </span>
          </div>
        </header>

        {!result ? (
          <section className="ceremony-register-card">
            <div className="ceremony-card-title">
              <span>INSCRIPTION À L’ÉVÉNEMENT</span>

              <h2>Formulaire de participation</h2>

              <p>
                Renseignez vos informations pour recevoir
                votre matricule de participant.
              </p>
            </div>

            <form
              onSubmit={handleSubmit}
              className="ceremony-form"
            >
              {/* NOM COMPLET */}
              <label className="ceremony-field">
                <span>Nom et prénoms <b>*</b></span>

                <input
                  name="full_name"
                  value={form.full_name}
                  onChange={update}
                  required
                  maxLength={255}
                  placeholder="Ex. Aïcha Traoré"
                  autoComplete="name"
                />
              </label>

              {/* EMAIL ET TÉLÉPHONE */}
              <div className="ceremony-form-grid">
                <label className="ceremony-field">
                  <span>Adresse e-mail <b>*</b></span>

                  <input
                    type="email"
                    name="email"
                    value={form.email}
                    onChange={update}
                    required
                    maxLength={254}
                    placeholder="exemple@gmail.com"
                    autoComplete="email"
                  />
                </label>

                <label className="ceremony-field">
                  <span>Numéro de téléphone <b>*</b></span>

                  <input
                    type="tel"
                    name="phone"
                    value={form.phone}
                    onChange={(e) => {
                      const digits = e.target.value
                        .replace(/\D/g, "")
                        .slice(0, 10);

                      setForm({ ...form, phone: digits });
                    }}
                    required
                    inputMode="numeric"
                    pattern="[0-9]{10}"
                    minLength={10}
                    maxLength={10}
                    placeholder="Ex. 0700000000"
                    autoComplete="tel"
                  />

                  <small className="field-hint">
                    10 chiffres sans espace
                  </small>
                </label>
              </div>

              {/* COMMUNE ET ORGANISATION */}
              <div className="ceremony-form-grid">
                <label className="ceremony-field">
                  <span>Commune de résidence <b>*</b></span>

                  <select
                    name="commune"
                    value={form.commune}
                    onChange={update}
                    required
                  >
                    <option value="">
                      Sélectionnez votre commune
                    </option>

                    {[
                      "Abobo",
                      "Adjamé",
                      "Anyama",
                      "Attécoubé",
                      "Bingerville",
                      "Cocody",
                      "Koumassi",
                      "Marcory",
                      "Plateau",
                      "Port-Bouët",
                      "Songon",
                      "Treichville",
                      "Yopougon",
                    ].map((commune) => (
                      <option key={commune} value={commune}>
                        {commune}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="ceremony-field">
                  <span>Organisation / association</span>

                  <select
                    name="organization"
                    value={form.organization}
                    onChange={update}
                  >
                    <option value="">
                      Sélectionnez une organisation
                    </option>
                    <option value="Nouroul Qur'An">
                      Nouroul Qur'An
                    </option>
                    <option value="AEEMCI">AEEMCI</option>
                    <option value="DCJS Délices des cœurs">
                      DCJS Délices des cœurs
                    </option>
                    <option value="Institut Dar-Es-Saadat">
                      Institut Dar-Es-Saadat
                    </option>
                    <option value="Autre">Autre</option>
                    <option value="Aucune">
                      Aucune organisation
                    </option>
                  </select>
                </label>
              </div>

              {form.organization === "Autre" && (
                <label className="ceremony-field">
                  <span>Précisez votre organisation</span>

                  <input
                    value={otherOrganization}
                    onChange={(e) =>
                      setOtherOrganization(e.target.value)
                    }
                    placeholder="Nom de votre organisation"
                    maxLength={150}
                    required
                  />
                </label>
              )}

              {error && (
                <div className="ceremony-form-error">
                  {error}
                </div>
              )}

              <button
                className="ceremony-submit"
                type="submit"
                disabled={loading}
              >
                {loading
                  ? "Enregistrement en cours..."
                  : "Confirmer mon inscription"}
              </button>

              <small className="ceremony-privacy">
                Vos informations sont utilisées uniquement pour
                l'organisation et l'accueil de la cérémonie.
              </small>
            </form>
          </section>
        ) : (
          /* PAGE DE CONFIRMATION */
          <section className="ceremony-success-card">
            <CheckCircle2 size={48} />

            <span>INSCRIPTION CONFIRMÉE</span>

            <h2>Merci, {result.full_name} !</h2>

            <p>
              Votre inscription à la cérémonie a bien été
              enregistrée. Conservez votre matricule et
              présentez ce QR code à l’accueil le jour J.
            </p>

            {/* BILLET À TÉLÉCHARGER */}
 
<div className="ceremony-ticket" ref={ticketRef}>
  <div className="ceremony-ticket-header">
    <span className="ceremony-ticket-brand">NOUROUL QUR’AN</span>
    <span className="ceremony-ticket-label">TICKET DE PARTICIPATION</span>
    <div className="ceremony-ticket-line" />
  </div>

  <div className="ceremony-ticket-body">
    <p className="ceremony-ticket-name">{result.full_name}</p>

    <div className="ceremony-ticket-qr">
      <img
        src={qrUrl}
        alt={`QR code ${result.matricule}`}
        crossOrigin="anonymous"
      />
    </div>

    <span className="ceremony-ticket-matricule">
      {result.matricule}
    </span>

        <div className="ceremony-ticket-details">
        <strong>CÉRÉMONIE DE LANCEMENT</strong>
        <span>Samedi 19 décembre 2026</span>
        <span>08h00 – 17h00</span>
        <span>Mosquée Firad — Angré, Abidjan</span>
        </div>
    </div>

        <div className="ceremony-ticket-footer">
            <span>Méditons sur les versets du Coran</span>
        </div>
        </div>

        <div className="ceremony-ticket-actions">
        <button type="button" onClick={copyCode}>
            <Copy size={16} />
            Copier le matricule
        </button>

        <button type="button" onClick={downloadTicket}>
            <Download size={16} />
            Télécharger mon ticket
        </button>
        </div>


            

            {error && (
              <div className="ceremony-form-error">
                {error}
              </div>
            )}

            <p className="ceremony-ticket-note">
              Pensez à faire une capture d’écran de ce billet
              et conservez-le pour le jour de la cérémonie.
            </p>

            <a
              href="/programme-ceremonie.pdf"
              download="programme-ceremonie.pdf"
              className="ceremony-program-download"
            >
              <Download size={17} />
              Télécharger le programme de la journée
            </a>
          </section>
        )}
      </div>
    </main>
  );
}
