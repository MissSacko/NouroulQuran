import { Component } from 'react'

// Empêche une erreur dans un composant de rendre toute l'application blanche.
export default class ErrorBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('Erreur capturée par ErrorBoundary :', error, info?.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children

    return (
      <main className="section">
        <div className="container" style={{ textAlign: 'center', padding: '60px 20px' }}>
          <h1>Une erreur est survenue</h1>
          <p>La page a rencontré un problème inattendu. Tes données ne sont pas perdues.</p>
          <button
            type="button"
            className="btn"
            onClick={() => window.location.reload()}
            style={{ marginTop: 16 }}
          >
            Recharger la page
          </button>
        </div>
      </main>
    )
  }
}
