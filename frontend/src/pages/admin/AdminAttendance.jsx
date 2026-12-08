
import { useCallback, useEffect, useState, useRef } from "react";
import { Html5Qrcode } from "html5-qrcode";
import {
  Search,
  Users,
  UserCheck,
  UserRoundX,
  ScanLine,
  Upload,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Trash2,
} from "lucide-react";

import AdminLayout from "../../components/admin/AdminLayout";
import {
  getAttendanceStats,
  getAttendanceParticipants,
  checkInParticipant,
  importAttendanceParticipants,
  deleteAttendanceParticipant,
} from "../../services/api";

export default function AdminAttendance() {
  const [stats, setStats] = useState({
    total: 0,
    present: 0,
    pending: 0,
  });

  const [participants, setParticipants] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");

  const [agent, setAgent] = useState(
    localStorage.getItem("nq_attendance_agent") || ""
  );

  const [manualCode, setManualCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [message, setMessage] = useState(null);
  const [scannerOn, setScannerOn] = useState(false);
  const audioContextRef = useRef(null);

// Préparer le son après une interaction de l'utilisateur
function unlockAudio() {
  const AudioContextClass =
    window.AudioContext || window.webkitAudioContext;

  if (!AudioContextClass) return;

  if (!audioContextRef.current) {
    audioContextRef.current = new AudioContextClass();
  }

  if (audioContextRef.current.state === "suspended") {
    audioContextRef.current.resume();
  }
}

// Jouer le son de succès ou d'erreur
function playScanSound(type) {
  const audio = audioContextRef.current;

  if (!audio || audio.state !== "running") return;

  const now = audio.currentTime;

  const notes =
    type === "success"
      ? [
          { frequency: 660, delay: 0 },
          { frequency: 880, delay: 0.16 },
        ]
      : [
          { frequency: 220, delay: 0 },
          { frequency: 165, delay: 0.2 },
        ];

  notes.forEach(({ frequency, delay }) => {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();

    oscillator.type = "sine";
    oscillator.frequency.value = frequency;

    gain.gain.setValueAtTime(0.0001, now + delay);
    gain.gain.exponentialRampToValueAtTime(
      0.18,
      now + delay + 0.02
    );
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      now + delay + 0.18
    );

    oscillator.connect(gain);
    gain.connect(audio.destination);

    oscillator.start(now + delay);
    oscillator.stop(now + delay + 0.2);
  });
}

  // Charger les statistiques et les participants
  const refresh = useCallback(async () => {
    const [nextStats, rows] = await Promise.all([
      getAttendanceStats(),
      getAttendanceParticipants({ search, status }),
    ]);

    setStats(nextStats);
    setParticipants(rows);
  }, [search, status]);

  useEffect(() => {
    let alive = true;

    setLoading(true);

    Promise.all([
      getAttendanceStats(),
      getAttendanceParticipants({ search, status }),
    ])
      .then(([nextStats, rows]) => {
        if (alive) {
          setStats(nextStats);
          setParticipants(rows);
        }
      })
      .catch((e) => {
        if (alive) {
          setMessage({
            type: "error",
            text: e.message || "Impossible de charger les participants.",
          });
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [search, status]);

  // Valider une présence
  async function validate(code) {
    const clean = (code || "").trim().toUpperCase();

    if (!clean) return;

    if (!agent.trim()) {
      setMessage({
        type: "error",
        text: "Saisis d'abord le nom de l'agent d'accueil.",
      });
      return;
    }

    if (busy) return;

    setBusy(true);
    setMessage(null);

    try {
      localStorage.setItem("nq_attendance_agent", agent.trim());

      const result = await checkInParticipant(clean, agent.trim());

      setMessage({
        type: "success",
        text: `${result.participant.full_name} — présence validée (${result.participant.matricule}).`,
      });
      

      setManualCode("");
      await refresh();
    } catch (e) {
      setMessage({
        type: "error",
        text: e.message || "Pointage impossible.",
      });

      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  // Scanner QR
  useEffect(() => {
    if (!scannerOn) return undefined;

    let scanner;
    let stopped = false;

    const start = async () => {
      try {
        scanner = new Html5Qrcode("nq-qr-reader");

        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 10,
            qrbox: { width: 230, height: 230 },
            aspectRatio: 1,
          },
          async (decodedText) => {
            if (busy || stopped) return;

            stopped = true;
            await validate(decodedText);

            if (scanner && scanner.isScanning) {
              try {
                await scanner.pause(true);
              } catch {}

              window.setTimeout(() => {
                if (!stopped || !scanner?.isScanning) return;

                try {
                  scanner.resume();
                  stopped = false;
                } catch {}
              }, 1300);
            }
          },
          () => {}
        );
      } catch (e) {
        setMessage({
          type: "error",
          text: "Caméra inaccessible. Autorise l'accès à la caméra ou utilise la saisie manuelle.",
        });
      }
    };

    start();

    return () => {
      stopped = true;

      if (scanner?.isScanning) {
        scanner.stop().catch(() => {});
      }

      scanner?.clear().catch(() => {});
    };
  }, [scannerOn, agent, busy]);

  // Importer un fichier CSV
  async function handleImport(event) {
    const file = event.target.files?.[0];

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
      setMessage({
        type: "error",
        text: e.message || "Import impossible.",
      });
    } finally {
      setBusy(false);
      event.target.value = "";
    }
  }

  // Supprimer un participant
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
            onClick={() => setScannerOn((v) => !v)}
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
            onClick={() =>
              refresh().catch((e) =>
                setMessage({
                  type: "error",
                  text: e.message,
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
                      <small>
                        {p.checked_in_at
                          ? new Date(
                              p.checked_in_at +
                                (p.checked_in_at.endsWith("Z") ? "" : "Z")
                            ).toLocaleString("fr-FR")
                          : ""}
                      </small>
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
