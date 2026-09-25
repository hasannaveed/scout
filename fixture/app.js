const list = document.querySelector('#products');
const empty = document.querySelector('#empty');
const editor = document.querySelector('#editor');
const form = document.querySelector('#product-form');
const notice = document.querySelector('#notice');
const error = document.querySelector('#form-error');

function addRow(product) {
  const row = document.createElement('li');
  const name = document.createElement('span');
  const price = document.createElement('span');
  name.textContent = product.name;
  price.textContent = `$${product.price}`;
  row.append(name, price);
  list.append(row);
  empty.hidden = true;
  filterProducts();
}

function filterProducts() {
  const query = document.querySelector('#product-search').value.trim().toLowerCase();
  const rows = [...list.children];
  rows.forEach(row => { row.hidden = !row.firstElementChild.textContent.toLowerCase().includes(query); });
  const visible = rows.filter(row => !row.hidden).length;
  document.querySelector('#product-count').textContent = query ? `${visible} of ${rows.length} products` : `${rows.length} ${rows.length === 1 ? 'product' : 'products'}`;
}
document.querySelector('#product-search').addEventListener('input', filterProducts);

async function load() {
  try {
    const response = await fetch('/api/products');
    if (!response.ok) throw new Error('Could not load the catalog. Refresh to try again.');
    const products = await response.json();
    list.replaceChildren();
    empty.hidden = products.length > 0;
    products.forEach(addRow);
  } catch (failure) { notice.textContent = failure.message; }
}

document.querySelector('#create')?.addEventListener('click', () => {
  form.reset();
  error.textContent = '';
  editor.showModal();
});
document.querySelector('#cancel').addEventListener('click', () => { editor.close(); notice.textContent = 'Product creation cancelled.'; });
editor.addEventListener('cancel', () => { notice.textContent = 'Product creation cancelled.'; });
form.addEventListener('invalid', event => {
  error.textContent = event.target.id === 'name' ? 'Enter a product name.' : 'Enter a price between $0.00 and $999,999.99.';
}, true);
form.addEventListener('submit', async event => {
  event.preventDefault();
  error.textContent = '';
  const submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  try {
    const response = await fetch('/api/products', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: form.elements.name.value, price: form.elements.price.value }),
    });
    const product = await response.json();
    if (!response.ok) throw new Error(product.error);
    addRow(product);
    notice.textContent = 'Product added.';
    editor.close();
  } catch (failure) { error.textContent = failure.message; }
  finally { submit.disabled = false; }
});
void load();
