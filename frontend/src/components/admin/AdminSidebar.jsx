
import { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { removeAdminKey } from "../../services/api";

const items = [
  ["Tableau de bord", "/admin/dashboard", "⌂"],
  ["Soirées", "/admin/soirees", "◉"],
  ["Séries", "/admin/series", "◈"],
  ["Tafsirs", "/admin/tafsirs", "☾"],
  ["Événements", "/admin/events", "◆"],
  ["Messages", "/admin/contacts", "✉"],
  ["Présences cérémonie", "/admin/attendance", "✓"],
];

export default function AdminSidebar() {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);

  function closeMenu() {
    setIsOpen(false);
  }

  function logout() {
    removeAdminKey();
    closeMenu();
    navigate("/admin/login");
  }

  return (
    <>
      {/* Barre supérieure visible uniquement sur mobile */}
      <div className="admin-mobile-bar">
        <button
          type="button"
          className="admin-menu-toggle"
          onClick={() => setIsOpen(true)}
          aria-label="Ouvrir le menu"
          aria-expanded={isOpen}
        >
          <span />
          <span />
          <span />
        </button>

        <div className="admin-mobile-brand">
          <div className="admin-logo">NQ</div>
          <div>
            <strong>Nouroul Qur'An</strong>
            <span>Administration</span>
          </div>
        </div>
      </div>

      {/* Fond sombre derrière la sidebar */}
      <button
        type="button"
        className={`admin-sidebar-overlay ${isOpen ? "visible" : ""}`}
        onClick={closeMenu}
        aria-label="Fermer le menu"
        tabIndex={isOpen ? 0 : -1}
      />

      {/* Sidebar */}
      <aside
        className={`admin-sidebar ${isOpen ? "is-open" : ""}`}
        aria-hidden={!isOpen && window.innerWidth <= 640}
      >
        <div className="admin-brand">
          <div className="admin-logo">NQ</div>

          <div>
            <strong>Nouroul Qur'An</strong>
            <span>Administration</span>
          </div>

          <button
            type="button"
            className="admin-sidebar-close"
            onClick={closeMenu}
            aria-label="Fermer le menu"
          >
            ×
          </button>
        </div>

        <div className="admin-sidebar-label">
          MENU PRINCIPAL
        </div>

        <nav className="admin-nav">
          {items.map(([label, path, icon]) => (
            <NavLink
              key={path}
              to={path}
              onClick={closeMenu}
              className={({ isActive }) =>
                `admin-nav-item ${isActive ? "active" : ""}`
              }
            >
              <span className="admin-nav-icon">{icon}</span>
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="admin-sidebar-bottom">
          <div className="admin-slogan">
            Méditons sur les versets du Coran.
          </div>

          <button
            className="admin-logout"
            onClick={logout}
            type="button"
          >
            ↪ Déconnexion
          </button>
        </div>
      </aside>
    </>
  );
}
