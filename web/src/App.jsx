import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import ReactMarkdown from 'react-markdown';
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
const SAFE_TOOL_INPUT_FIELDS = {
  search_restaurants: [
    'city',
    'cuisine',
    'veg',
    'max_price',
    'min_rating',
    'max_eta',
    'min_spice'
  ],
  add_to_cart: ['quantity', 'mode', 'exclude_allergens', 'max_total']
};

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

function getToolStatus(part) {
  if (part.state === 'approval-requested') return 'Awaiting confirmation';
  if (part.state === 'approval-responded') {
    return part.approval?.approved ? 'Approved' : 'Declined';
  }
  if (part.state === 'output-denied') return 'Declined';
  if (part.state === 'output-error') return 'Failed';
  if (part.state === 'output-available') return 'Done';
  return 'Running';
}

function getSanitizedToolInput(part, toolName) {
  const allowedFields = SAFE_TOOL_INPUT_FIELDS[toolName] || [];
  if (!part.input || typeof part.input !== 'object') return {};

  return Object.fromEntries(
    allowedFields
      .filter((key) => part.input[key] !== undefined)
      .map((key) => [key, part.input[key]])
  );
}

function getSafeErrorText(errorText) {
  if (typeof errorText !== 'string' || errorText.trim() === '') {
    return 'This action could not be completed.';
  }
  return errorText
    .replace(/\bBearer\s+\S+/gi, 'Bearer [hidden]')
    .replace(
      /\b(token|secret|authorization|api[_ -]?key)\s*[:=]\s*\S+/gi,
      '$1: [hidden]'
    )
    .replace(/\b[a-f0-9]{40,}\b/gi, '[hidden]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[hidden]')
    .slice(0, 180);
}

function getToolSummary(part, toolName) {
  if (part.state === 'output-error') {
    return `Could not ${toolName.replaceAll('_', ' ')}: ${getSafeErrorText(part.errorText)}`;
  }

  const input = part.input || {};
  const output = part.output || {};
  switch (toolName) {
    case 'search_restaurants': {
      const description = [
        input.veg === true ? 'veg food' : input.veg === false ? 'food' : 'restaurants',
        input.cuisine,
        Number.isFinite(input.max_price) ? `under ₹${input.max_price}` : '',
        input.city ? `in ${input.city}` : ''
      ].filter(Boolean).join(' ');
      return `Searching ${description}`;
    }
    case 'get_menu':
      return output.restaurant?.name
        ? `Menu for ${output.restaurant.name} · ${output.dishes?.length || 0} dishes`
        : 'Loading menu';
    case 'add_to_cart': {
      const item = output.items?.find(
        ({ dishId }) => dishId === input.dish_id
      );
      if (input.mode === 'set' && input.quantity === 0) {
        return item ? `Removed ${item.name}` : 'Updated cart';
      }
      return item
        ? `Added ${item.name} ×${item.quantity}`
        : 'Updating cart';
    }
    case 'view_cart':
      return output.items
        ? output.items.length
          ? `Cart: ${output.items.length} item${output.items.length === 1 ? '' : 's'} · ₹${output.total}`
          : 'Cart is empty'
        : 'Checking cart';
    case 'preview_order':
      return Number.isFinite(output.total)
        ? `Preview ready: ₹${output.total}`
        : 'Preparing order preview';
    case 'place_order':
      return Number.isFinite(output.total)
        ? `Order placed · ₹${output.total}`
        : 'Placing order';
    case 'track_order':
      return output.status
        ? `Order status: ${output.status.replaceAll('_', ' ').toLowerCase()}`
        : 'Tracking order';
    case 'cancel_order':
      return output.status === 'CANCELLED'
        ? 'Order cancelled'
        : 'Cancelling order';
    default:
      return 'Working';
  }
}

function getPreviewTotal(messages, confirmationId) {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const parts = messages[messageIndex].parts;
    for (let partIndex = parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = parts[partIndex];
      if (
        getToolName(part) === 'preview_order' &&
        part.state === 'output-available' &&
        part.output?.confirmationId === confirmationId &&
        typeof part.output.total === 'number'
      ) {
        return part.output.total;
      }
    }
  }
  return null;
}

function ToolTrace({ part, messages, onApproveOrder, addToolApprovalResponse }) {
  const toolName = getToolName(part);

  if (part.state === 'approval-requested' && toolName === 'place_order') {
    const total = getPreviewTotal(messages, part.input?.confirmation_id);
    return (
      <div className="tool-trace approval-trace">
        <div className="approval-heading">
          <strong>
            {total === null
              ? 'Order amount unavailable; preview again to continue.'
              : `Confirm placing this order for ₹${total}?`}
          </strong>
          <span>Awaiting confirmation</span>
        </div>
        <div className="approval-actions">
          <button
            type="button"
            disabled={total === null}
            onClick={() => onApproveOrder(part, total)}
          >
            {total === null ? 'Confirm order' : `Confirm order · ₹${total}`}
          </button>
          <button
            type="button"
            aria-label="Cancel order placement"
            onClick={() =>
              addToolApprovalResponse({
                id: part.approval.id,
                approved: false,
                reason: 'The user cancelled order placement.'
              })
            }
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const safeInput = getSanitizedToolInput(part, toolName);
  const summary = getToolSummary(part, toolName);

  if (toolName === 'preview_order' && part.state === 'output-available') {
    return (
      <section className="tool-trace preview-card" aria-label="Order preview">
        <div className="preview-card-heading">
          <strong>{summary}</strong>
          <span>{getToolStatus(part)}</span>
        </div>
        <p>
          ETA: {part.output.etaMinutes} minutes
          {part.output.destination?.city
            ? ` · Delivery to ${part.output.destination.city}`
            : ''}
        </p>
      </section>
    );
  }

  return (
    <details className="tool-trace">
      <summary>
        <strong>{summary}</strong>
        <span>{getToolStatus(part)}</span>
      </summary>
      {Object.keys(safeInput).length > 0 && (
        <pre>{JSON.stringify(safeInput, null, 2)}</pre>
      )}
    </details>
  );
}

function ChatScreen({ token, onLogout }) {
  const [draft, setDraft] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const [cart, setCart] = useState(null);
  const [cartError, setCartError] = useState('');
  const [cartLoading, setCartLoading] = useState(true);
  const [conversationId] = useState(() => globalThis.crypto.randomUUID());
  const approvalTokenRef = useRef('');
  const refreshedToolCallsRef = useRef(new Set());
  const cartRequestIdRef = useRef(0);
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/chat',
        headers: { Authorization: `Bearer ${token}` },
        prepareSendMessagesRequest: ({ id, messages, trigger, messageId, body }) => {
          const orderApprovalToken = approvalTokenRef.current;
          approvalTokenRef.current = '';
          return {
            body: {
              ...body,
              id,
              messages,
              trigger,
              messageId,
              ...(orderApprovalToken ? { orderApprovalToken } : {})
            }
          };
        }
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
    id: conversationId,
    transport,
    sendAutomaticallyWhen:
      lastAssistantMessageIsCompleteWithApprovalResponses
  });

  const refreshCart = useCallback(async () => {
    const requestId = ++cartRequestIdRef.current;
    setCartLoading(true);
    try {
      const response = await fetch('/api/cart', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (!response.ok) throw new Error(getErrorMessage(data));
      if (!Array.isArray(data.items) || typeof data.total !== 'number') {
        throw new Error('The server returned an invalid cart.');
      }
      if (requestId !== cartRequestIdRef.current) return;
      setCart(data);
      setCartError('');
    } catch (requestError) {
      if (requestId !== cartRequestIdRef.current) return;
      setCartError(requestError.message || 'The cart could not be loaded.');
    } finally {
      if (requestId === cartRequestIdRef.current) setCartLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refreshCart();
  }, [refreshCart]);

  useEffect(() => {
    let shouldRefresh = false;
    for (const message of messages) {
      for (const part of message.parts) {
        const toolName = getToolName(part);
        const completedOrderChange =
          ['place_order', 'cancel_order'].includes(toolName) &&
          part.state === 'output-available';
        const cartUpdate =
          toolName === 'add_to_cart' &&
          ['output-available', 'output-error'].includes(part.state);
        if (
          (completedOrderChange || cartUpdate) &&
          typeof part.toolCallId === 'string' &&
          !refreshedToolCallsRef.current.has(part.toolCallId)
        ) {
          refreshedToolCallsRef.current.add(part.toolCallId);
          shouldRefresh = true;
        }
      }
    }
    if (shouldRefresh) void refreshCart();
  }, [messages, refreshCart]);

  async function approveOrder(part, amount) {
    setApprovalError('');
    try {
      const approvalResponse = await fetch('/api/chat/order-approval', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          conversationId,
          confirmationId: part.input.confirmation_id,
          approvalId: part.approval.id,
          toolCallId: part.toolCallId,
          amount
        })
      });
      const data = await approvalResponse.json();
      if (!approvalResponse.ok || typeof data.approvalToken !== 'string') {
        throw new Error(getErrorMessage(data));
      }

      approvalTokenRef.current = data.approvalToken;
      addToolApprovalResponse({
        id: part.approval.id,
        approved: true
      });
    } catch (requestError) {
      approvalTokenRef.current = '';
      setApprovalError(requestError.message);
    }
  }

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
                      return <div
                        className="message-bubble"
                        key={`${message.id}-${index}`}
                      >
                        {message.role === 'assistant' ? (
                          <ReactMarkdown>{part.text}</ReactMarkdown>
                        ) : (
                          part.text
                        )}
                      </div>;
                    }
                    if (
                      part.type === 'dynamic-tool' ||
                      part.type.startsWith('tool-')
                    ) {
                      return (
                        <ToolTrace
                          key={part.toolCallId}
                          part={part}
                          messages={messages}
                          onApproveOrder={approveOrder}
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
          {approvalError && (
            <p className="chat-error" role="alert">{approvalError}</p>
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
          {cartLoading && !cart ? (
            <p className="cart-message" role="status">Loading cart…</p>
          ) : cartError && !cart ? (
            <div className="cart-load-error" role="alert">
              <p>{cartError}</p>
              <button type="button" onClick={() => void refreshCart()}>
                Try again
              </button>
            </div>
          ) : cart?.items.length ? (
            <div className="cart-items" aria-live="polite">
              {cart.restaurant?.name && <p>{cart.restaurant.name}</p>}
              {cart.items.map((item) => (
                <div className="cart-item" key={item.dishId}>
                  <span>{item.quantity} × {item.name}</span>
                  <strong>₹{item.lineTotal}</strong>
                </div>
              ))}
              {cart.conflicts?.map((conflict) => (
                <p className="cart-conflict" key={conflict.dishId}>
                  {conflict.name} conflicts with {conflict.allergens.join(', ')}.
                </p>
              ))}
            </div>
          ) : (
            <div className="empty-cart">
              <div className="cart-illustration" aria-hidden="true">⌑</div>
              <h3>Your cart is waiting</h3>
              <p>Add a dish you love and it’ll show up here.</p>
            </div>
          )}
          {cartError && cart && (
            <p className="cart-load-error" role="alert">{cartError}</p>
          )}
          {cart?.maxTotal !== null && cart?.maxTotal !== undefined && (
            <p className="cart-limit">Cart limit · ₹{cart.maxTotal}</p>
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
