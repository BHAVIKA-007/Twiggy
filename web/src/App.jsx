import { useMemo, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses
} from 'ai';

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

function getToolName(part) {
  if (part.type === 'dynamic-tool') return part.toolName;
  return part.type.startsWith('tool-') ? part.type.slice(5) : '';
}

function getCartFromMessages(messages) {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const parts = messages[messageIndex].parts;
    for (let partIndex = parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = parts[partIndex];
      const toolName = getToolName(part);
      if (toolName === 'place_order' && part.state === 'output-available') {
        return { items: [], total: 0 };
      }
      if (
        ['view_cart', 'add_to_cart'].includes(toolName) &&
        part.state === 'output-available' &&
        part.output &&
        Array.isArray(part.output.items) &&
        typeof part.output.total === 'number'
      ) {
        return part.output;
      }
    }
  }
  return null;
}

function displayToolOutput(output) {
  return typeof output === 'string'
    ? output
    : JSON.stringify(output, null, 2);
}

function ToolTrace({ part, addToolApprovalResponse }) {
  const toolName = getToolName(part);
  const label = toolName.replaceAll('_', ' ');

  if (part.state === 'approval-requested' && toolName === 'place_order') {
    return (
      <div className="tool-trace approval-trace">
        <strong>Confirm placing this order?</strong>
        <div className="approval-actions">
          <button
            type="button"
            onClick={() =>
              addToolApprovalResponse({
                id: part.approval.id,
                approved: true
              })
            }
          >
            Place order
          </button>
          <button
            type="button"
            onClick={() =>
              addToolApprovalResponse({
                id: part.approval.id,
                approved: false,
                reason: 'The user declined to place the order.'
              })
            }
          >
            Keep editing
          </button>
        </div>
      </div>
    );
  }

  let detail = `Calling ${label}…`;
  if (part.state === 'output-available') detail = 'Completed';
  if (part.state === 'output-error') detail = part.errorText;
  if (part.state === 'output-denied') detail = 'Approval declined';
  if (part.state === 'approval-responded') {
    detail = part.approval.approved ? 'Approved' : 'Approval declined';
  }

  return (
    <details className="tool-trace">
      <summary>
        <strong>{label}</strong>
        <span>{detail}</span>
      </summary>
      {part.input !== undefined && (
        <pre>Input: {displayToolOutput(part.input)}</pre>
      )}
      {part.state === 'output-available' && (
        <pre>Output: {displayToolOutput(part.output)}</pre>
      )}
    </details>
  );
}

function ChatScreen({ token, onLogout }) {
  const [draft, setDraft] = useState('');
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/chat',
        headers: { Authorization: `Bearer ${token}` }
      }),
    [token]
  );
  const {
    messages,
    sendMessage: sendChatMessage,
    addToolApprovalResponse,
    status,
    error,
    clearError
  } = useChat({
    transport,
    sendAutomaticallyWhen:
      lastAssistantMessageIsCompleteWithApprovalResponses
  });
  const cart = getCartFromMessages(messages);

  function sendMessage(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || status !== 'ready') return;
    sendChatMessage({ text });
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
                <article
                  className={`message-entry ${message.role}`}
                  key={message.id}
                >
                  {message.parts.map((part, index) => {
                    if (part.type === 'text') {
                      return (
                        <p className="message-bubble" key={`${message.id}-${index}`}>
                          {part.text}
                        </p>
                      );
                    }
                    if (
                      part.type === 'dynamic-tool' ||
                      part.type.startsWith('tool-')
                    ) {
                      return (
                        <ToolTrace
                          key={part.toolCallId}
                          part={part}
                          addToolApprovalResponse={addToolApprovalResponse}
                        />
                      );
                    }
                    return null;
                  })}
                </article>
              ))
            )}
          </div>
          {status !== 'ready' && (
            <p className="chat-status" role="status">
              {status === 'error' ? 'The response stopped.' : 'Twiggy is thinking…'}
            </p>
          )}
          {error && (
            <p className="chat-error" role="alert">
              {error.message}{' '}
              <button type="button" onClick={clearError}>Dismiss</button>
            </p>
          )}
          <form className="composer" onSubmit={sendMessage}>
            <label className="visually-hidden" htmlFor="chat-message">Message</label>
            <input
              id="chat-message"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={status !== 'ready'}
              placeholder="Type a message…"
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={!draft.trim() || status !== 'ready'}
            >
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
            <span className="cart-count">{cart?.items.length || 0}</span>
          </div>
          {cart?.items.length ? (
            <div className="cart-items" aria-live="polite">
              {cart.restaurant?.name && <p>{cart.restaurant.name}</p>}
              {cart.items.map((item) => (
                <div className="cart-item" key={item.dishId}>
                  <span>{item.quantity} × {item.name}</span>
                  <strong>₹{item.lineTotal}</strong>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-cart">
              <div className="cart-illustration" aria-hidden="true">⌑</div>
              <h3>Your cart is waiting</h3>
              <p>Add a dish you love and it’ll show up here.</p>
            </div>
          )}
          <div className="cart-total">
            <span>Total</span>
            <strong>₹{cart?.total || 0}</strong>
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
    <ChatScreen token={token} onLogout={logout} />
  ) : (
    <AuthScreen onAuthenticated={setToken} />
  );
}
