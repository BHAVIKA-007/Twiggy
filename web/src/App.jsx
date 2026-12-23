import { useState } from 'react';

const TOKEN_KEY = 'twiggy_token';
const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'];
const ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut'
];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

function getErrorMessage(data) {
  const details = Array.isArray(data.details)
    ? data.details.map(({ path, message }) => `${path}: ${message}`).join('; ')
    : '';
  return details ? `${data.error}: ${details}` : data.error || 'Request failed';
}

async function submitCredentials(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(getErrorMessage(data));
  if (typeof data.token !== 'string' || data.token.length === 0) {
    throw new Error('The server did not return a valid token.');
  }
  return data.token;
}

function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState([]);
  const [city, setCity] = useState(CITIES[0]);
  const [budget, setBudget] = useState('500');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function toggleAllergen(allergen) {
    setAllergens((selected) =>
      selected.includes(allergen)
        ? selected.filter((item) => item !== allergen)
        : [...selected, allergen]
    );
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const body =
        mode === 'signup'
          ? {
              email,
              password,
              address,
              diet,
              allergens,
              city,
              budget: Number(budget)
            }
          : { email, password };
      const token = await submitCredentials(`/auth/${mode}`, body);
      sessionStorage.setItem(TOKEN_KEY, token);
      onAuthenticated(token);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-layout">
      <section className="intro-panel">
        <div className="brand-mark" aria-hidden="true">T</div>
        <p className="eyebrow">YOUR FOOD, YOUR WAY</p>
        <h1>A little more magic in every meal.</h1>
        <p className="intro-copy">
          Find something delicious that fits your taste, your needs, and your
          day.
        </p>
        <div className="intro-note">
          <span aria-hidden="true">✦</span>
          Thoughtful picks, made for you.
        </div>
      </section>

      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-tabs" role="tablist" aria-label="Account access">
          <button
            type="button"
            className={mode === 'login' ? 'active' : ''}
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setError('');
            }}
          >
            Log in
          </button>
          <button
            type="button"
            className={mode === 'signup' ? 'active' : ''}
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => {
              setMode('signup');
              setError('');
            }}
          >
            Create account
          </button>
        </div>

        <div className="auth-heading">
          <p className="eyebrow">{mode === 'signup' ? 'WELCOME IN' : 'GOOD TO SEE YOU'}</p>
          <h2 id="auth-title">
            {mode === 'signup' ? 'Create your account' : 'Welcome back'}
          </h2>
          <p>
            {mode === 'signup'
              ? 'Tell us a little about what you love.'
              : 'Log in to pick up where you left off.'}
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>

          {mode === 'signup' && (
            <>
              <label>
                Delivery address
                <input
                  type="text"
                  autoComplete="street-address"
                  required
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                />
              </label>

              <div className="form-row">
                <label>
                  Diet
                  <select value={diet} onChange={(event) => setDiet(event.target.value)}>
                    {DIETS.map((option) => (
                      <option key={option} value={option}>
                        {option.charAt(0).toUpperCase() + option.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  City
                  <select value={city} onChange={(event) => setCity(event.target.value)}>
                    {CITIES.map((option) => (
                      <option key={option} value={option}>{option}</option>
                    ))}
                  </select>
                </label>
              </div>

              <fieldset className="allergen-fieldset">
                <legend>Allergens to avoid</legend>
                <div className="allergen-options">
                  {ALLERGENS.map((allergen) => (
                    <label className="check-option" key={allergen}>
                      <input
                        type="checkbox"
                        checked={allergens.includes(allergen)}
                        onChange={() => toggleAllergen(allergen)}
                      />
                      <span>{allergen.replace('_', ' ')}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <label>
                Budget (₹)
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                />
              </label>
            </>
          )}

          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={submitting}>
            {submitting
              ? 'Please wait…'
              : mode === 'signup'
                ? 'Create account'
                : 'Log in'}
          </button>
        </form>
      </section>
    </main>
  );
}

function ChatScreen({ onLogout }) {
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState([]);

  function sendMessage(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setMessages((current) => [...current, { id: crypto.randomUUID(), text }]);
    setDraft('');
  }

  return (
    <main className="chat-layout">
      <header className="chat-header">
        <a className="header-brand" href="/" aria-label="Twiggy Genie home">
          <span className="brand-mark small" aria-hidden="true">T</span>
          <span>Twiggy Genie</span>
        </a>
        <button className="logout-button" type="button" onClick={onLogout}>
          Log out
        </button>
      </header>

      <div className="chat-content">
        <section className="conversation-panel" aria-label="Conversation">
          <div className="conversation-heading">
            <p className="eyebrow">YOUR TABLE IS READY</p>
            <h1>What sounds good?</h1>
            <p>Tell us what you’re in the mood for.</p>
          </div>
          <div className="message-list" aria-live="polite">
            {messages.length === 0 ? (
              <p className="empty-messages">Your conversation will appear here.</p>
            ) : (
              messages.map((message) => (
                <p className="message-bubble" key={message.id}>{message.text}</p>
              ))
            )}
          </div>
          <form className="composer" onSubmit={sendMessage}>
            <label className="visually-hidden" htmlFor="chat-message">Message</label>
            <input
              id="chat-message"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Type a message…"
            />
            <button type="submit" aria-label="Send message" disabled={!draft.trim()}>
              <span aria-hidden="true">↑</span>
            </button>
          </form>
        </section>

        <aside className="cart-panel" aria-labelledby="cart-title">
          <div className="cart-heading">
            <div>
              <p className="eyebrow">YOUR PICKS</p>
              <h2 id="cart-title">Your cart</h2>
            </div>
            <span className="cart-count">0</span>
          </div>
          <div className="empty-cart">
            <div className="cart-illustration" aria-hidden="true">⌑</div>
            <h3>Your cart is waiting</h3>
            <p>Add a dish you love and it’ll show up here.</p>
          </div>
          <div className="cart-total">
            <span>Total</span>
            <strong>₹0</strong>
          </div>
        </aside>
      </div>
    </main>
  );
}

export default function App() {
  const [token, setToken] = useState(
    () => sessionStorage.getItem(TOKEN_KEY) || ''
  );

  function logout() {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken('');
  }

  return token ? (
    <ChatScreen onLogout={logout} />
  ) : (
    <AuthScreen onAuthenticated={setToken} />
  );
}
