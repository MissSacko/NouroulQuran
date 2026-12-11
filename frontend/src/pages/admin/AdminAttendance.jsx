import { useCallback, useEffect, useRef, useState } from "react";
import { Html5Qrcode } from "html5-qrcode";
import {
  Search, Users, UserCheck, UserRoundX, ScanLine,
  Upload, RefreshCw, CheckCircle2, AlertCircle, Trash2
} from "lucide-react";

import AdminLayout from "../../components/admin/AdminLayout";
import {
  getAttendanceStats,
  getAttendanceParticipants,
  checkInParticipant,
  importAttendanceParticipants,
  deleteAttendanceParticipant,
} from "../../services/api";

const READER_ID = "nq-qr-reader";
const AGENT_STORAGE_KEY = "nq_attendance_agent";

// Délai pendant lequel un scan est ignoré après un pointage (anti double-scan)
const SCAN_COOLDOWN_MS = 1500;
// Un même QR code n'est pas retraité avant ce délai
const SAME_CODE_WINDOW_MS = 4000;

// Le backend renvoie des dates UTC sans suffixe "Z" : on l'ajoute.
function formatCheckInDate(value) {
  if (!value) return "";
  const iso = /(Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("fr-FR");
}

export default function AdminAttendance() {
  const [stats, setStats] = useState({ total: 0, present: 0, pending: 0 });
  const [participants, setParticipants] = useState([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState("all");

  const [agent, setAgent] = useState(
    () => localStorage.getItem(AGENT_STORAGE_KEY) || ""
  );

  const [manualCode, setManualCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [message, setMessage] = useState(null);
  const [scannerOn, setScannerOn] = useState(false);

  // -----------------------------------------------------------------
  // Refs : les callbacks du scanner doivent toujours lire les DERNIÈRES
  // valeurs sans que l'effet de la caméra ne soit relancé.
  // -----------------------------------------------------------------
  const agentRef = useRef(agent);
  const busyRef = useRef(false);
  const scanLockedRef = useRef(false);
  const lastScanRef = useRef({ code: "", at: 0 });
  const validateRef = useRef(null);
  const scannerQueueRef = useRef(Promise.resolve());
  const successAudioRef = useRef(null);
  const errorAudioRef = useRef(null);

  useEffect(() => {
    agentRef.current = agent;
  }, [agent]);

  // -----------------------------------------------------------------
  // Sons (fichiers présents dans /public/media/audio)
  // -----------------------------------------------------------------
  useEffect(() => {
    const success = new Audio("/media/audio/scan-success.mp3");
    const error = new Audio("/media/audio/scan-error.mp3");
    success.preload = "auto";
    error.preload = "auto";
    successAudioRef.current = success;
    errorAudioRef.current = error;

    return () => {
      success.pause();
      error.pause();
      successAudioRef.current = null;
      errorAudioRef.current = null;
    };
  }, []);

  // À appeler depuis un clic : autorise la lecture audio par le navigateur.
  function unlockAudio() {
    [successAudioRef.current, errorAudioRef.current].forEach((audio) => {
      if (!audio) return;
      audio.muted = true;
      audio
        .play()
        .then(() => {
          audio.pause();
          audio.currentTime = 0;
          audio.muted = false;
        })
        .catch(() => {
          audio.muted = false;
        });
    });
  }

  function playScanSound(type) {
    const audio =
      type === "success" ? successAudioRef.current : errorAudioRef.current;
    if (!audio) return;

    audio.pause();
    audio.currentTime = 0;
    audio.muted = false;
    audio.play().catch(() => {});
  }

  // -----------------------------------------------------------------
  // Chargement des données
  // -----------------------------------------------------------------
  const refresh = useCallback(async () => {
    const [nextStats, rows] = await Promise.all([
      getAttendanceStats(),
      getAttendanceParticipants({ search: debouncedSearch, status }),
    ]);
    setStats(nextStats);
    setParticipants(rows);
  }, [debouncedSearch, status]);

  // Anti-rafale : on attend 300 ms après la dernière frappe
  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(id);
  }, [search]);

  useEffect(() => {
    let alive = true;
    setLoading(true);

    Promise.all([
      getAttendanceStats(),
      getAttendanceParticipants({ search: debouncedSearch, status }),
    ])
      .then(([nextStats, rows]) => {
        if (!alive) return;
        setStats(nextStats);
        setParticipants(rows);
      })
      .catch((e) => {
        if (!alive) return;
        setMessage({
          type: "error",
          text: e.message || "Impossible de charger les participants.",
        });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [debouncedSearch, status]);

  // -----------------------------------------------------------------
  // Validation d'une présence (ne lève JAMAIS d'exception)
  // -----------------------------------------------------------------
  async function validate(code) {
    const clean = (code || "").trim().toUpperCase();
    if (!clean) return;

    const agentName = agentRef.current.trim();

    if (!agentName) {
      setMessage({
        type: "error",
        text: "Saisis d'abord le nom de l'agent d'accueil.",
      });
      playScanSound("error");
      return;
    }

    if (busyRef.current) return;

    busyRef.current = true;
    setBusy(true);
    setMessage(null);

    try {
      localStorage.setItem(AGENT_STORAGE_KEY, agentName);

      const result = await checkInParticipant(clean, agentName);

      setMessage({
        type: "success",
        text: `${result.participant.full_name} — présence validée (${result.participant.matricule}).`,
      });
      setManualCode("");
      playScanSound("success");
    } catch (e) {
      setMessage({
        type: "error",
        text: e.message || "Pointage impossible.",
      });
      playScanSound("error");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }

    // Le tableau se met à jour en arrière-plan : un échec ici ne doit pas
    // faire croire que le pointage a échoué.
    refresh().catch(() => {});
  }

  // Toujours pointer vers la dernière version de validate
  validateRef.current = validate;

  // -----------------------------------------------------------------
  // Scanner QR
  //
  // RÈGLES (c'est ce qui causait la page blanche) :
  //  1. L'effet ne dépend QUE de `scannerOn` : jamais de busy / agent.
  //  2. La caméra reste allumée entre deux scans ; on se contente
  //     d'ignorer les scans pendant la validation (verrou + délai).
  //  3. stop() / clear() sont toujours enveloppés dans try/catch, car la
  //     librairie lève des exceptions de type string de façon synchrone.
  //  4. Démarrage et arrêt sont sérialisés dans une file : en dev
  //     (React StrictMode) l'effet est joué deux fois, et deux caméras
  //     ne doivent jamais se disputer le même <div>.
  // -----------------------------------------------------------------
  useEffect(() => {
    if (!scannerOn) return undefined;

    let cancelled = false;
    let instance = null;

    scanLockedRef.current = false;

    const handleDecode = (decodedText) => {
      if (cancelled || scanLockedRef.current || busyRef.current) return;

      const code = (decodedText || "").trim().toUpperCase();
      if (!code) return;

      const now = Date.now();
      const last = lastScanRef.current;
      if (last.code === code && now - last.at < SAME_CODE_WINDOW_MS) return;

      scanLockedRef.current = true;
      lastScanRef.current = { code, at: now };

      Promise.resolve(validateRef.current?.(code))
        .catch(() => {})
        .finally(() => {
          window.setTimeout(() => {
            scanLockedRef.current = false;
          }, SCAN_COOLDOWN_MS);
        });
    };

    const startTask = async () => {
      if (cancelled) return;

      try {
        instance = new Html5Qrcode(READER_ID);
        await instance.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 230, height: 230 }, aspectRatio: 1 },
          handleDecode,
          () => {}
        );
      } catch (e) {
        console.error("Erreur caméra :", e);
        if (!cancelled) {
          setMessage({
            type: "error",
            text: "Caméra inaccessible. Autorise l'accès à la caméra ou utilise la saisie manuelle.",
          });
          playScanSound("error");
          setScannerOn(false);
        }
      }
    };

    const teardownTask = async () => {
      const scanner = instance;
      instance = null;
      if (!scanner) return;

      try {
        if (scanner.isScanning) await scanner.stop();
      } catch (e) {
        console.warn("Arrêt du scanner :", e);
      }

      try {
        scanner.clear();
      } catch (e) {
        console.warn("Nettoyage du scanner :", e);
      }
    };

    scannerQueueRef.current = scannerQueueRef.current
      .then(startTask)
      .catch(() => {});

    return () => {
      cancelled = true;
      scannerQueueRef.current = scannerQueueRef.current
        .then(teardownTask)
        .catch(() => {});
    };
  }, [scannerOn]);

  // -----------------------------------------------------------------
  // Import CSV
  // -----------------------------------------------------------------
  async function handleImport(event) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    setBusy(true);
    setMessage(null);

    try {
      const result = await importAttendanceParticipants(file);

      setMessage({
        type: "success",
        text: `Import terminé : ${result.created} ajout(s), ${result.updated} mise(s) à jour, ${result.skipped} ligne(s) ignorée(s).`,
      });

      await refresh();
    } catch (e) {
      setMessage({ type: "error", text: e.message || "Import impossible." });
    } finally {
      setBusy(false);
      input.value = "";
    }
  }

  // -----------------------------------------------------------------
  // Suppression
  // -----------------------------------------------------------------
  async function handleDelete(participant) {
    const confirmed = window.confirm(
      `Veux-tu vraiment supprimer l'inscription de ${participant.full_name} (${participant.matricule}) ?`
    );
    if (!confirmed) return;

    setDeletingId(participant.id);
    setMessage(null);

    try {
      await deleteAttendanceParticipant(participant.id);

      setMessage({
        type: "success",
        text: `${participant.full_name} a été supprimé avec succès.`,
      });

      await refresh();
    } catch (e) {
      setMessage({
        type: "error",
        text: e.message || "Impossible de supprimer ce participant.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  const percentage = stats.total
    ? Math.round((stats.present / stats.total) * 100)
    : 0;

  return (
    <AdminLayout>
      <div className="page-heading">
        <span className="admin-overline">CÉRÉMONIE DE LANCEMENT</span>
        <h2>Gestion des présences</h2>
        <p>
          Scanne les billets QR ou recherche un matricule
          pour enregistrer les arrivées.
        </p>
      </div>

      {/* Statistiques */}
      <section className="attendance-stats">
        <article>
          <Users />
          <span>Inscrits</span>
          <strong>{stats.total}</strong>
        </article>

        <article>
          <UserCheck />
          <span>Présents</span>
          <strong>{stats.present}</strong>
        </article>

        <article>
          <UserRoundX />
          <span>En attente</span>
          <strong>{stats.pending}</strong>
        </article>

        <article>
          <CheckCircle2 />
          <span>Taux de présence</span>
          <strong>{percentage}%</strong>
        </article>
      </section>

      {/* Messages */}
      {message && (
        <div className={`admin-alert ${message.type}`} role="status">
          {message.type === "success" ? (
            <CheckCircle2 size={17} />
          ) : (
            <AlertCircle size={17} />
          )}
          {" "}
          {message.text}
        </div>
      )}

      {/* Pointage */}
      <section className="attendance-panel">
        <div className="attendance-panel-head">
          <div>
            <span className="admin-overline">POINTAGE À L'ACCUEIL</span>
            <h3>Scanner un billet</h3>
          </div>

          <button
            className="attendance-outline-btn"
            type="button"
            onClick={() => {
              unlockAudio();
              setScannerOn((v) => !v);
            }}
          >
            <ScanLine size={17} />
            {scannerOn ? "Fermer le scanner" : "Activer la caméra"}
          </button>
        </div>

        {scannerOn && (
          <div id="nq-qr-reader" className="attendance-reader" />
        )}

        <div className="attendance-form">
          <label>
            Nom de l'agent d'accueil
            <input
              value={agent}
              onChange={(e) => setAgent(e.target.value)}
              placeholder="Ex. Mariam — Accueil 1"
            />
          </label>

          <label className="attendance-code-label">
            Matricule du participant

            <div className="attendance-code-row">
              <div className="attendance-code-input">
                <span>NQ-2026-</span>

                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) =>
                    setManualCode(
                      e.target.value.replace(/\D/g, "").slice(0, 4)
                    )
                  }
                  placeholder="0001"
                  maxLength={4}
                  inputMode="numeric"
                  onKeyDown={(e) =>
                    e.key === "Enter" &&
                    manualCode.length === 4 &&
                    validate(`NQ-2026-${manualCode}`)
                  }
                />
              </div>

              <button
                type="button"
                disabled={busy || manualCode.length !== 4}
                onClick={() => validate(`NQ-2026-${manualCode}`)}
              >
                {busy ? "Validation…" : "Valider la présence"}
              </button>
            </div>
          </label>
        </div>
      </section>

      {/* Registre des participants */}
      <section className="attendance-panel">
        <div className="attendance-panel-head">
          <div>
            <span className="admin-overline">REGISTRE CENTRAL</span>
            <h3>Liste des participants</h3>
          </div>

          <label className="attendance-import">
            <Upload size={16} />
            Importer CSV

            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleImport}
              hidden
            />
          </label>
        </div>

        <p className="attendance-hint">
          Exporte les réponses de Google Sheets au format CSV,
          puis importe-les ici. Les matricules existants sont conservés.
        </p>

        <div className="attendance-toolbar">
          <div className="attendance-search">
            <Search size={17} />

            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nom, matricule, e-mail ou téléphone…"
            />
          </div>

          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="all">Tous les statuts</option>
            <option value="pending">En attente</option>
            <option value="present">Présents</option>
          </select>

          <button
            className="attendance-refresh"
            type="button"
            onClick={() =>
              refresh().catch((e) =>
                setMessage({
                  type: "error",
                  text: e.message || "Actualisation impossible.",
                })
              )
            }
          >
            <RefreshCw size={16} />
          </button>
        </div>

        <div className="admin-table-wrapper">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Participant</th>
                <th>Matricule</th>
                <th>Contact</th>
                <th>Statut</th>
                <th>Pointé par / heure</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="6">Chargement…</td>
                </tr>
              ) : participants.length === 0 ? (
                <tr>
                  <td colSpan="6">
                    Aucun participant. Importe d'abord le CSV de Google Sheets.
                  </td>
                </tr>
              ) : (
                participants.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.full_name}</strong>
                      <small>
                        {p.commune || "Commune non renseignée"}
                      </small>
                    </td>

                    <td>
                      <strong>{p.matricule}</strong>
                    </td>

                    <td>
                      {p.phone || "—"}
                      <small>{p.email || ""}</small>
                    </td>

                    <td>
                      <span
                        className={`attendance-status ${
                          p.is_present ? "present" : "pending"
                        }`}
                      >
                        {p.is_present ? "Présent" : "En attente"}
                      </span>
                    </td>

                    <td>
                      {p.checked_in_by || "—"}
                      <small>{formatCheckInDate(p.checked_in_at)}</small>
                    </td>

                    <td>
                      <button
                        type="button"
                        className="attendance-delete-btn"
                        title="Supprimer ce participant"
                        disabled={deletingId === p.id}
                        onClick={() => handleDelete(p)}
                      >
                        <Trash2 size={16} />
                        {deletingId === p.id
                          ? "Suppression…"
                          : "Supprimer"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </AdminLayout>
  );
}
