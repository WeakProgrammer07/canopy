// Lazily loaded theme catalog & preview card renderer for Settings -> Themes
export const THEME_GROUPS = [
  {
    "label": "Greens & Woods",
    "themes": [
      {
        "id": "forest",
        "name": "Forest",
        "desc": "Muted moss & linen"
      },
      {
        "id": "meadow",
        "name": "Meadow",
        "desc": "Warm olive & field"
      },
      {
        "id": "pine",
        "name": "Pine",
        "desc": "Evergreen & spruce"
      },
      {
        "id": "lichen",
        "name": "Lichen",
        "desc": "Eucalyptus & sea glass"
      },
      {
        "id": "fern",
        "name": "Fern",
        "desc": "Fresh canopy leaf"
      },
      {
        "id": "sage",
        "name": "Sage",
        "desc": "Soft dusty herb"
      }
    ]
  },
  {
    "label": "Water & Sky",
    "themes": [
      {
        "id": "coastal",
        "name": "Coastal",
        "desc": "Slate tide & salt"
      },
      {
        "id": "alpine",
        "name": "Alpine",
        "desc": "Mountain stone & slate"
      },
      {
        "id": "glacier",
        "name": "Glacier",
        "desc": "Clear ice & mineral"
      },
      {
        "id": "lagoon",
        "name": "Lagoon",
        "desc": "Deep teal & cove"
      },
      {
        "id": "fjord",
        "name": "Fjord",
        "desc": "Indigo inlet & water"
      },
      {
        "id": "mist",
        "name": "Mist",
        "desc": "Quiet morning rain"
      }
    ]
  },
  {
    "label": "Earth & Warmth",
    "themes": [
      {
        "id": "desert",
        "name": "Desert",
        "desc": "Soft sand & terracotta"
      },
      {
        "id": "cedar",
        "name": "Cedar",
        "desc": "Warm timber & amber"
      },
      {
        "id": "maple",
        "name": "Maple",
        "desc": "Autumn leaf & russet"
      },
      {
        "id": "orchard",
        "name": "Orchard",
        "desc": "Warm wheat & bronze"
      },
      {
        "id": "amber",
        "name": "Amber",
        "desc": "Pine resin & honey"
      },
      {
        "id": "sienna",
        "name": "Sienna",
        "desc": "Warm canyon clay"
      }
    ]
  },
  {
    "label": "Dusk & Stone",
    "themes": [
      {
        "id": "dusk",
        "name": "Dusk",
        "desc": "Quiet fog & heather"
      },
      {
        "id": "lavender",
        "name": "Lavender",
        "desc": "Soft mountain herb"
      },
      {
        "id": "rosehip",
        "name": "Rosehip",
        "desc": "Wild berry & clay"
      },
      {
        "id": "driftwood",
        "name": "Driftwood",
        "desc": "Weathered stone & ash"
      },
      {
        "id": "slate",
        "name": "Slate",
        "desc": "Wet river rock"
      },
      {
        "id": "basalt",
        "name": "Basalt",
        "desc": "Volcanic charcoal"
      }
    ]
  }
];

export function renderThemeCards(container, currentPalette, onSelect) {
  if (!container || container.dataset.rendered === '1') return;
  const frag = document.createDocumentFragment();
  for (const group of THEME_GROUPS) {
    const label = document.createElement('div');
    label.className = 'theme-group-label';
    label.textContent = group.label;
    frag.appendChild(label);

    for (const theme of group.themes) {
      const card = document.createElement('label');
      card.className = 'theme-card';
      card.dataset.preview = theme.id;

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'palette';
      input.value = theme.id;
      input.className = 'sr-only-input';
      input.checked = theme.id === currentPalette;
      input.addEventListener('change', () => {
        if (input.checked && typeof onSelect === 'function') onSelect(theme.id);
      });

      const preview = document.createElement('div');
      preview.className = 'theme-preview';
      preview.setAttribute('aria-hidden', 'true');
      preview.innerHTML =
        '<div class="theme-preview-sidebar">' +
          '<span class="theme-preview-dot"></span>' +
          '<span class="theme-preview-bar"></span>' +
          '<span class="theme-preview-bar"></span>' +
        '</div>' +
        '<div class="theme-preview-main">' +
          '<div class="theme-preview-head">' +
            '<span class="theme-preview-heading"></span>' +
            '<span class="theme-preview-pill"></span>' +
          '</div>' +
          '<div class="theme-preview-card">' +
            '<span class="theme-preview-line"></span>' +
            '<span class="theme-preview-line is-accent"></span>' +
          '</div>' +
        '</div>';

      const meta = document.createElement('div');
      meta.className = 'theme-card-meta';
      const titleRow = document.createElement('div');
      titleRow.className = 'theme-card-title-row';
      const nameEl = document.createElement('span');
      nameEl.className = 'theme-card-name';
      nameEl.textContent = theme.name;
      const checkEl = document.createElement('span');
      checkEl.className = 'theme-card-check';
      checkEl.setAttribute('aria-hidden', 'true');
      checkEl.innerHTML = '<svg viewBox="0 0 16 16" width="11" height="11"><path d="M3.5 8.5 6.5 11.5 12.5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      titleRow.append(nameEl, checkEl);

      const descEl = document.createElement('span');
      descEl.className = 'theme-card-desc';
      descEl.textContent = theme.desc;
      meta.append(titleRow, descEl);

      card.append(input, preview, meta);
      frag.appendChild(card);
    }
  }
  container.innerHTML = '';
  container.appendChild(frag);
  container.dataset.rendered = '1';
}
