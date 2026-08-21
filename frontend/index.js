function post(type, payload) {
  return fetch('/api/bus/players/' + type, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

const form = document.getElementById('form');
const formHeading = document.getElementById('form-heading');
const submitBtn = document.getElementById('submit-btn');
const cancelBtn = document.getElementById('cancel-btn');
const nameInput = document.getElementById('name');
const teamInput = document.getElementById('team');
const countryInput = document.getElementById('country');
const countrySuggestions = document.getElementById('country-suggestions');
const aliasesInput = document.getElementById('aliases');

let editingId = null;
let expandedId = null;
let countries = [];
let selectedCountry = '';

// Same country normalization match's cockpit already uses, so a player's
// country lands as the same code scheme (not "USA"/"United States"/"us" as
// three different free-typed values) — needed for a profile to ever show a
// consistent flag/name later.
function countryLabel(code) {
  const value = String(code || '').toLowerCase();
  const country = countries.find(
    (c) => c.code === value || c.id === value || c.iso?.toLowerCase() === value,
  );
  return country ? `${country.name} (${country.iso})` : code || '';
}

function normalizeCountry(value) {
  const q = String(value || '')
    .trim()
    .toLowerCase();
  const country = countries.find(
    (c) => c.code === q || c.id === q || c.iso?.toLowerCase() === q || c.name.toLowerCase() === q,
  );
  return country?.code || q;
}

countryInput.addEventListener('input', () => {
  selectedCountry = normalizeCountry(countryInput.value);
});

function loadCountries() {
  const es = new EventSource('/api/bus/countries/stream');
  es.onmessage = (e) => {
    es.close();
    countries = JSON.parse(e.data)?.countries || [];
  };
}

// countries is an optional module — only wire the combobox up if it's
// actually installed, same guard match's cockpit uses.
fetch('/api/modules')
  .then((r) => r.json())
  .then((modules) => {
    if (!modules.some((m) => m.name === 'countries')) return;
    loadCountries();
    zhagoCombobox(countryInput, countrySuggestions, {
      getCandidates: (q) =>
        countries
          .filter(
            (c) =>
              !q ||
              c.name.toLowerCase().includes(q) ||
              c.code.includes(q) ||
              c.iso.toLowerCase().includes(q),
          )
          .map((c) => ({ label: c.name, meta: c.iso, code: c.code })),
      onSelect: (c) => {
        selectedCountry = c.code;
        countryInput.value = countryLabel(c.code);
      },
    });
  });

function parseAliases(value) {
  return value
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
}

function startEdit(p) {
  editingId = p.id;
  nameInput.value = p.name;
  teamInput.value = p.team || '';
  selectedCountry = p.country || '';
  countryInput.value = countryLabel(p.country);
  aliasesInput.value = (p.aliases || []).join(', ');
  formHeading.textContent = 'Edit player';
  submitBtn.textContent = 'Save';
  cancelBtn.classList.remove('hidden');
  nameInput.focus();
}

function stopEdit() {
  editingId = null;
  selectedCountry = '';
  form.reset();
  formHeading.textContent = 'Add a player';
  submitBtn.textContent = 'Add';
  cancelBtn.classList.add('hidden');
}

cancelBtn.addEventListener('click', stopEdit);

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const payload = {
    name: nameInput.value,
    team: teamInput.value || undefined,
    country: selectedCountry || undefined,
    aliases: parseAliases(aliasesInput.value),
  };
  if (editingId) {
    post('edit', { id: editingId, ...payload });
  } else {
    post('create', payload);
  }
  stopEdit();
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

function renderProfile(p) {
  const total = p.wins + p.losses;
  const record = total ? p.wins + 'W - ' + p.losses + 'L' : 'No recorded matches yet';

  const games = Object.keys(p.characterUsage);
  const usageHtml = games.length
    ? games
        .map((game) => {
          const chars = p.characterUsage[game];
          const entries = Object.entries(chars).sort((a, b) => b[1] - a[1]);
          const total = entries.reduce((sum, [, count]) => sum + count, 0);
          return (
            '<div class="profile-game"><strong>' +
            escapeHtml(game) +
            '</strong><ul class="character-usage">' +
            entries
              .map(
                ([name, count]) =>
                  '<li>' + escapeHtml(name) + ' — ' + Math.round((count / total) * 100) + '%</li>',
              )
              .join('') +
            '</ul></div>'
          );
        })
        .join('')
    : '';

  return (
    '<div class="profile"><p class="record">' +
    record +
    '</p>' +
    usageHtml +
    '</div>'
  );
}

function render(players) {
  const list = document.getElementById('list');
  list.innerHTML = '';
  document.getElementById('empty-hint').style.display = players.length ? 'none' : 'block';

  for (const p of players) {
    const li = document.createElement('li');
    li.className = 'list-group-item';

    const row = document.createElement('div');
    row.className = 'd-flex align-items-center gap-2';

    const name = document.createElement('span');
    name.className = 'player-name';
    name.textContent = p.name;
    name.addEventListener('click', () => {
      expandedId = expandedId === p.id ? null : p.id;
      render(players);
    });
    row.appendChild(name);

    const meta = [p.team, countryLabel(p.country)].filter(Boolean).join(' · ');
    if (meta) {
      const metaEl = document.createElement('span');
      metaEl.className = 'text-body-secondary small';
      metaEl.textContent = meta;
      row.appendChild(metaEl);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-outline-secondary btn-sm ms-auto';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => startEdit(p));
    row.appendChild(editBtn);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-outline-danger btn-sm';
    removeBtn.textContent = 'Remove';
    removeBtn.addEventListener('click', () => {
      if (editingId === p.id) stopEdit();
      post('delete', { id: p.id });
    });
    row.appendChild(removeBtn);

    li.appendChild(row);

    if (expandedId === p.id) {
      const profile = document.createElement('div');
      profile.innerHTML = renderProfile(p);
      li.appendChild(profile);
    }

    list.appendChild(li);
  }
}

const source = new EventSource('/api/bus/players/stream');
source.onmessage = (e) => render(JSON.parse(e.data) || []);
