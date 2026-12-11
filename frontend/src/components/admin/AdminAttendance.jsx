import { useCallback, useEffect, useRef, useState } from "react";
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
  Volume2,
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
  // ==========================================
  // ÉTATS
  // ==========================================

  const [stats, setStats] = useState({
    total: 0,
    present: 0,
    pending: 0,
  });

  const [participants, setParticipants] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");

  const [agent, setAgent] = useState(
    () => localStorage.getItem("nq_attendance_agent") || ""
  );

  const [manualCode, setManualCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const [message, setMessage] = useState(null);
  const [scannerOn, setScannerOn] = useState(false);
  const [scanResult, setScanResult] = useState(null);

  // Références audio et scanner
  const successAudioRef = useRef(null);
  const errorAudioRef = useRef(null);
  const scannerRef = useRef(null);
  const scanLockedRef = useRef(false);
  const busyRef = useRef(false);

  // Refs pour toujours disposer des dernières valeurs
  // dans les callbacks du scanner (évite les closures périmées)
  const agentRef = useRef(agent);
  const refreshRef = useRef(null);
  const validateRef = useRef(null);

  useEffect(() => {
    agentRef.current = agent;
  }, [agent]);

  // ==========================================
  // INITIALISATION DES SONS
  // ==========================================

  useEffect(() => {
    const successAudio = new Audio("/media/audio/scan-success.mp3");
    const errorAudio = new Audio("/media/audio/scan-error.mp3");

    successAudio.preload = "auto";
    errorAudio.preload = "auto";

    successAudioRef.current = successAudio;
    errorAudioRef.current = errorAudio;

    return () => {
      successAudio.pause();
      errorAudio.pause();

      successAudioRef.current = null;
      errorAudioRef.current = null;
    };
  }, []);

  // Déverrouiller la lecture audio après un clic utilisateur
  async function unlockAudio() {
    const audios = [
      successAudioRef.current,
      errorAudioRef.current,
    ].filter(Boolean);

    await Promise.all(
      audios.map(async (audio) => {
        try {
          audio.muted = true;
          audio.currentTime = 0;

          await audio.play();

          audio.pause();
          audio.currentTime = 0;
          audio.muted = false;
        } catch (error) {
          audio.muted = false;
          console.warn("Préparation audio :", error);
        }
      })
    );
  }

  function playScanSound(type) {
    const audio =
      type === "success"
        ? successAudioRef.current
        : errorAudioRef.current;

    if (!audio) return;

    audio.pause();
    audio.currentTime = 0;
    audio.muted = false;

    audio.play().catch((error) => {
      console.warn("Lecture du son impossible :", error);
    });
  }

  // ==========================================
  // CHARGEMENT DES DONNÉES
  // ==========================================

  const refresh = useCallback(async () => {
    const [nextStats, rows] = await Promise.all([
      getAttendanceStats(),
      getAttendanceParticipants({ search, status }),
    ]);

    setStats(nextStats);
    setParticipants(rows);
  }, [search, status]);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    let alive = true;

    setLoading(true);

    Promise.all([
      getAttendanceStats(),
      getAttendanceParticipants({ search, status }),
    ])
      .then(([nextStats, rows]) => {
        if (!alive) return;

        setStats(nextStats);
        setParticipants(rows);
      })
      .catch((error) => {
        if (!alive) return;

        setMessage({
          type: "error",
          text:
            error.message ||
            "Impossible de charger les participants.",
        });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [search, status]);

  // ==========================================
  // VALIDATION DU POINTAGE
  // ==========================================

  async function validate(code) {
  const clean = (code || "").trim().toUpperCase();
  const currentAgent = (agentRef.current || "").trim();

  if (!clean || busyRef.current) return;

  if (!currentAgent) {
    setMessage({
      type: "error",
      text: "Saisis d'abord le nom de l'agent d'accueil.",
    });
    playScanSound("error");
    return;
  }

  busyRef.current = true;
  setBusy(true);
  setMessage(null);
  setScanResult(null);

  try {
    localStorage.setItem("nq_attendance_agent", currentAgent);

    const result = await checkInParticipant(clean, currentAgent);

    const participant =
      result?.participant ??
      result?.data?.participant ??
      result?.data ??
      result;

    const confirmedParticipant = {
      ...participant,
      matricule: participant?.matricule || clean,
      full_name: participant?.full_name || participant?.name || "Participant",
    };

    setScanResult(confirmedParticipant);
    setManualCode("");

    playScanSound("success");

    // La confirmation s'affiche même si l'actualisation échoue.
    try {
      await refreshRef.current?.()?.catch()
    } catch (refreshError) {
      console.error("Actualisation impossible :", refreshError);
    }
  } catch (error) {
    playScanSound("error");

    setMessage({
      type: "error",
      text: error.message || "Pointage impossible.",
    });

    try {
      await refreshRef.current?.()?.catch()
    } catch (refreshError) {
      console.error("Actualisation impossible :", refreshError);
    }
  } finally {
    busyRef.current = false;
    setBusy(false);
  }
}

  // Toujours pointer vers la dernière version de validate
  validateRef.current = validate;

  // ==========================================
  // SCANNER QR
  // ==========================================

useEffect(() => {
  if (!scannerOn) return undefined;

  let cancelled = false;
  let scanner = null;
  let stopPromise = null;

  scanLockedRef.current = false;

  async function stopAndClear() {
    if (stopPromise) return stopPromise;

    stopPromise = (async () => {
      if (!scanner) return;

      try {
        if (scanner.isScanning) {
          await scanner.stop();
        }
      } catch (error) {
        console.warn("Arrêt du scanner :", error);
      }

      try {
        if (!scanner.isScanning) {
          scanner.clear();
        }
      } catch (error) {
        console.warn("Nettoyage du scanner :", error);
      }

      if (scannerRef.current === scanner) {
        scannerRef.current = null;
      }
    })();

    return stopPromise;
  }

  async function startScanner() {
    try {
      const element = document.getElementById("nq-qr-reader");

      if (!element || cancelled) return;

      scanner = new Html5Qrcode("nq-qr-reader");
      scannerRef.current = scanner;

      await scanner.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: { width: 230, height: 230 },
          aspectRatio: 1,
        },
        async (decodedText) => {
          if (
            cancelled ||
            scanLockedRef.current ||
            busyRef.current
          ) {
            return;
          }

          scanLockedRef.current = true;

          // Arrêter complètement la caméra AVANT le pointage.
          await stopAndClear();

          if (cancelled) return;

          setScannerOn(false);

          // Ensuite seulement, envoyer le matricule au serveur.
          await validateRef.current?.(decodedText);
        },
        () => {}
      );

      // Si le composant a été fermé pendant le démarrage.
      if (cancelled) {
        await stopAndClear();
      }
    } catch (error) {
      if (!cancelled) {
        console.error("Erreur caméra :", error);

        setMessage({
          type: "error",
          text:
            "Impossible de démarrer la caméra. Vérifie les autorisations ou utilise la saisie manuelle.",
        });

        playScanSound("error");
        setScannerOn(false);
      }
    }
  }

  startScanner();

  return () => {
    cancelled = true;
    stopAndClear();
  };
}, [scannerOn]);
  // ==========================================
  // IMPORT CSV
  // ==========================================

  async function handleImport(event) {
    const file = event.target.files?.[0];

    if (!file) return;

    setBusy(true);
    busyRef.current = true;
    setMessage(null);

    try {
      const result = await importAttendanceParticipants(file);

      setMessage({
        type: "success",
        text: `Import terminé : ${result.created} ajout(s), ${result.updated} mise(s) à jour, ${result.skipped} ligne(s) ignorée(s).`,
      });

      await refresh();
    } catch (error) {
      setMessage({
        type: "error",
        text: error.message || "Import impossible.",
      });
    } finally {
      setBusy(false);
      busyRef.current = false;
      event.target.value = "";
    }
  }

  // ==========================================
  // SUPPRESSION
  // ==========================================

  async function handleDelete(participant) {
    const confirmed = window.confirm(
      `Voulez-vous vraiment supprimer l'inscription de ${participant.full_name} (${participant.matricule}) ? Cette action est irréversible.`
    );

    if (!confirmed) return;

    setDeletingId(participant.id);
    setMessage(null);

    try {
      await deleteAttendanceParticipant(participant.id);

      setMessage({
        type: "success",
        text: `L'inscription de ${participant.full_name} a été supprimée.`,
      });

      await refresh();
    } catch (error) {
      setMessage({
        type: "error",
        text: error.message || "Suppression impossible.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  // ==========================================
  // FERMETURE DE LA CONFIRMATION
  // ==========================================

  function continueAttendance() {
    setScanResult(null);
    setMessage(null);
    setManualCode("");
  }

  // ==========================================
  // STATISTIQUES
  // ==========================================

  const percentage = stats.total
    ? Math.round((stats.present / stats.total) * 100)
    : 0;

  // ==========================================
  // AFFICHAGE
  // ==========================================

  return (
    <AdminLayout>
      {/* =====================================
          CONFIRMATION DU POINTAGE
      ====================================== */}

      {scanResult && (
        <div className="attendance-success-overlay">
          <div
            className="attendance-success-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="attendance-success-title"
          >
            <div className="attendance-success-icon">
              <CheckCircle2 size={42} />
            </div>

            <span className="attendance-success-label">
              POINTAGE CONFIRMÉ
            </span>

            <h2 id="attendance-success-title">
              Présence enregistrée !
            </h2>

            <p className="attendance-success-intro">
              Le participant a été enregistré avec succès.
            </p>

            <div className="attendance-success-person">
              <span>PARTICIPANT</span>

              <strong>{scanResult.full_name}</strong>

              <div className="attendance-success-matricule">
                {scanResult.matricule}
              </div>

              {scanResult.phone && (
                <p>Téléphone : {scanResult.phone}</p>
              )}

              {scanResult.email && (
                <p>E-mail : {scanResult.email}</p>
              )}

              {scanResult.commune && (
                <p>Commune : {scanResult.commune}</p>
              )}
            </div>

            <button
              type="button"
              className="attendance-success-continue"
              onClick={continueAttendance}
            >
              Continuer le pointage
            </button>

            <p className="attendance-success-note">
              Vous pouvez maintenant scanner le billet suivant.
            </p>
          </div>
        </div>
      )}

      {/* =====================================
          EN-TÊTE
      ====================================== */}

      <div className="page-heading">
        <span className="admin-overline">
          CÉRÉMONIE DE LANCEMENT
        </span>

        <h2>Gestion des présences</h2>

        <p>
          Scanne les billets QR ou recherche un matricule
          pour enregistrer les arrivées.
        </p>
      </div>

      {/* =====================================
          STATISTIQUES
      ====================================== */}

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

      {/* =====================================
          MESSAGE
      ====================================== */}

      {message && (
        <div
          className={`admin-alert ${message.type}`}
          role="status"
          aria-live="polite"
        >
          {message.type === "success" ? (
            <CheckCircle2 size={17} />
          ) : (
            <AlertCircle size={17} />
          )}

          {message.text}
        </div>
      )}

      {/* =====================================
          POINTAGE
      ====================================== */}

      <section className="attendance-panel">
        <div className="attendance-panel-head">
          <div>
            <span className="admin-overline">
              POINTAGE À L'ACCUEIL
            </span>

            <h3>Scanner un billet</h3>
          </div>

          <button
            type="button"
            className="attendance-outline-btn"
            disabled={busy}
            onClick={async () => {
              await unlockAudio();
              setMessage(null);
              setScannerOn((value) => !value);
            }}
          >
            <ScanLine size={17} />

            {scannerOn
              ? "Fermer le scanner"
              : "Activer la caméra"}
          </button>
        </div>

        {/* Le conteneur reste toujours dans le DOM :
            html5-qrcode a besoin de l'élément pendant l'arrêt de la caméra */}
        <div
          id="nq-qr-reader"
          className="attendance-reader"
          style={{ display: scannerOn ? "block" : "none" }}
        />

        <div className="attendance-form">
          <label>
            Nom de l'agent d'accueil

            <input
              value={agent}
              onChange={(event) => setAgent(event.target.value)}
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
                  onChange={(event) =>
                    setManualCode(
                      event.target.value
                        .replace(/\D/g, "")
                        .slice(0, 4)
                    )
                  }
                  placeholder="0001"
                  maxLength={4}
                  inputMode="numeric"
                  onKeyDown={async (event) => {
                    if (
                      event.key === "Enter" &&
                      manualCode.length === 4
                    ) {
                      await unlockAudio();
                      validate(`NQ-2026-${manualCode}`);
                    }
                  }}
                />
              </div>

              <button
                type="button"
                disabled={busy || manualCode.length !== 4}
                onClick={async () => {
                  await unlockAudio();
                  validate(`NQ-2026-${manualCode}`);
                }}
              >
                {busy ? "Validation…" : "Valider la présence"}
              </button>
            </div>
          </label>
        </div>

        <p className="attendance-hint">
          <Volume2 size={14} />
          Un signal sonore confirme les validations et signale les erreurs.
        </p>
      </section>

      {/* =====================================
          REGISTRE DES PARTICIPANTS
      ====================================== */}

      <section className="attendance-panel">
        <div className="attendance-panel-head">
          <div>
            <span className="admin-overline">
              REGISTRE CENTRAL
            </span>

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
              disabled={busy}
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
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Nom, matricule, e-mail ou téléphone…"
            />
          </div>

          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="all">Tous les statuts</option>
            <option value="pending">En attente</option>
            <option value="present">Présents</option>
          </select>

          <button
            type="button"
            className="attendance-refresh"
            onClick={() =>
              refresh().catch((error) =>
                setMessage({
                  type: "error",
                  text: error.message || "Actualisation impossible.",
                })
              )
            }
            title="Actualiser"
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
                <th>Action</th>
              </tr>
            </thead>

            <tbody>
              {loading ? (
                <tr>
                  <td colSpan="6">Chargement…</td>
                </tr>
              ) : participants.length === 0 ? (
                <tr>
                  <td colSpan="6">Aucun participant trouvé.</td>
                </tr>
              ) : (
                participants.map((participant) => (
                  <tr key={participant.id}>
                    <td>
                      <strong>{participant.full_name}</strong>

                      <small>
                        {participant.commune ||
                          "Commune non renseignée"}
                      </small>
                    </td>

                    <td>
                      <strong>{participant.matricule}</strong>
                    </td>

                    <td>
                      {participant.phone || "—"}

                      <small>{participant.email || ""}</small>
                    </td>

                    <td>
                      <span
                        className={`attendance-status ${
                          participant.is_present
                            ? "present"
                            : "pending"
                        }`}
                      >
                        {participant.is_present
                          ? "Présent"
                          : "En attente"}
                      </span>
                    </td>

                    <td>
                      {participant.checked_in_by || "—"}

                      <small>
                        {participant.checked_in_at
                          ? new Date(
                              participant.checked_in_at.endsWith("Z")
                                ? participant.checked_in_at
                                : `${participant.checked_in_at}Z`
                            ).toLocaleString("fr-FR")
                          : ""}
                      </small>
                    </td>

                    <td>
                      <button
                        type="button"
                        className="attendance-delete-btn"
                        title="Supprimer ce participant"
                        disabled={deletingId === participant.id}
                        onClick={() => handleDelete(participant)}
                      >
                        <Trash2 size={16} />

                        {deletingId === participant.id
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
