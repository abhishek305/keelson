const $ = (id) => document.getElementById(id);
const state = { page: 1, pages: 1, me: null, seq: 0 };
const money = (cents) => `$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, { ...options, headers: { authorization: `Bearer ${$('user').value}`, 'content-type': 'application/json', ...options.headers } });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body.error.message), { code: body.error.code });
  return body;
}

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

async function loadOrders() {
  const seq = ++state.seq;
  const data = await api(`/orders?${new URLSearchParams({ q: $('q').value, status: $('status').value, page: state.page })}`);
  if (seq !== state.seq) return; // a newer search already answered
  state.pages = data.pages;
  $('rows').replaceChildren(...data.items.map((o) => {
    const row = el('tr', '', { 'data-testid': 'order-row', 'data-id': o.id });
    row.append(el('td', o.id), el('td', o.customer), el('td', o.product), el('td', money(o.totalCents)), el('td', o.status, { 'data-testid': 'row-status' }));
    row.onclick = () => openOrder(o.id);
    return row;
  }));
  $('empty').hidden = data.total > 0;
  $('page').textContent = `Page ${data.page} of ${data.pages}`;
  $('prev').disabled = data.page <= 1;
  $('next').disabled = data.page >= data.pages;
}

async function openOrder(id) {
  const [order, notes] = await Promise.all([api(`/orders/${id}`), api(`/orders/${id}/notes`)]);
  const panel = $('detail');
  panel.hidden = false;
  panel.replaceChildren(
    el('h2', `Order ${order.id}`, { 'data-testid': 'detail-title' }),
    el('p', `${order.customer} · ${order.quantity} × ${order.product} · ${money(order.totalCents)}`),
    el('p', order.status, { 'data-testid': 'detail-status' }),
  );
  const list = el('ul', '', { 'data-testid': 'notes' });
  list.append(...notes.map((n) => el('li', `${n.author}: ${n.body}`)));
  panel.append(el('h3', 'Notes'), list);
  if (state.me.role !== 'viewer') {
    const input = el('input', '', { 'data-testid': 'note-input', 'aria-label': 'New note' });
    const button = el('button', 'Add note', { 'data-testid': 'add-note' });
    button.onclick = async () => {
      try {
        await api(`/orders/${id}/notes`, { method: 'POST', body: JSON.stringify({ body: input.value }) });
        await openOrder(id);
      } catch (err) { toast(err.message); }
    };
    panel.append(input, button);
  }
}

function toast(message) { $('toast').textContent = message; }

async function signIn() {
  state.me = await api('/me');
  state.page = 1;
  $('detail').hidden = true;
  $('new').hidden = state.me.role === 'viewer';
  await loadOrders();
}

$('user').onchange = signIn;
for (const id of ['q', 'status']) $(id).oninput = () => { state.page = 1; loadOrders(); };
$('prev').onclick = () => { state.page--; loadOrders(); };
$('next').onclick = () => { state.page++; loadOrders(); };
$('new').onclick = async () => {
  const products = await api('/products');
  const form = $('create-form');
  form.reset();
  $('create-error').textContent = '';
  form.dataset.key = crypto.randomUUID();
  form.productId.replaceChildren(...products.map((p) => el('option', `${p.name} (${p.stock} left)`, { value: p.id })));
  $('create').showModal();
};
$('create-close').onclick = () => $('create').close();
$('create-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    const order = await api('/orders', { method: 'POST', headers: { 'idempotency-key': form.dataset.key }, body: JSON.stringify({ customer: form.customer.value, productId: Number(form.productId.value), quantity: Number(form.quantity.value) }) });
    $('create').close();
    toast(`Order ${order.id} placed`);
    state.page = 1;
    await loadOrders();
  } catch (err) { $('create-error').textContent = err.message; }
};
signIn();
