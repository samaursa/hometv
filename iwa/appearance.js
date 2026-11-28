const groups = [
  {key:'theme',name:'Theme',choices:[
    ['velvet','Velvet'],['marquee','Marquee'],['blueprint','Blueprint'],['greenhouse','Greenhouse'],
    ['signal','Signal'],['glacier','Glacier'],['embers','Embers'],
  ]},
  {key:'cards',name:'Cards',choices:[
    ['classic','Classic'],['soft','Soft corners'],['flush','Edge to edge'],['frame','Gallery frame'],
    ['glass','Floating glass'],['overlay','Title overlay'],['square','Square cover'],['panorama','Panorama'],['plaque','Nameplate'],
  ]},
  {key:'buttons',name:'Buttons',choices:[
    ['default','Theme default'],['solid','Solid'],['pill','Pill'],['square','Square'],['glass','Glass'],
    ['split','Two-tone'],['underline','Underline'],['raised','Raised'],['ticket','Ticket edge'],['contrast','High contrast'],
  ]},
  {key:'layout',name:'Overall layout',choices:[
    ['featured','Featured grid'],['compact','Compact grid'],['gallery','Gallery'],
    ['spotlight','Spotlight'],['shelves','Genre shelves'],['wall','Library wall'],
  ]},
  {key:'focus',name:'Focus',choices:[
    ['default','Theme default'],['ring','Contrast ring'],['lift','Lift'],['glow','Glow'],
  ]},
];
const looks = [
  ['Opening Night',{theme:'marquee',cards:'frame',buttons:'raised',layout:'spotlight',focus:'glow'}],
  ['Firelight',{theme:'embers',cards:'panorama',buttons:'split',layout:'gallery',focus:'glow'}],
  ['Velvet Lounge',{theme:'velvet',cards:'glass',buttons:'glass',layout:'featured',focus:'glow'}],
];
const legacy = {cards:{framed:'frame',default:'classic'},layout:{default:'featured'}};
const storageKey = 'hometv.appearance.v1';

export function setupAppearance({isBack,moveFocus,splitRows,onLayoutChange}) {
  const root = document.documentElement;
  const dialog = document.querySelector('#appearance');
  const trigger = document.querySelector('#appearance-open');
  const options = document.querySelector('#appearance-options');
  const back = document.querySelector('#appearance-back');
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  const selected = {};
  const choicesByKey = new Map();
  const lookButtons = [];

  function apply(key,value) {
    selected[key] = value;
    root.dataset[key] = value;
    for (const button of choicesByKey.get(key)) {
      button.setAttribute('aria-pressed',String(button.value === value));
    }
  }

  function commit(changes) {
    const layout = selected.layout;
    for (const [key,value] of Object.entries(changes)) apply(key,value);
    updateLooks();
    try { localStorage.setItem(storageKey,JSON.stringify(selected)); } catch {}
    if (selected.layout !== layout) onLayoutChange();
  }

  function updateLooks() {
    for (const {button,look} of lookButtons) {
      const active = Object.entries(look).every(([key,value]) => selected[key] === value);
      button.setAttribute('aria-pressed',String(active));
    }
  }

  const presets = document.querySelector('#appearance-looks');
  for (const [name,look] of looks) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pref-row';
    button.textContent = name;
    button.onclick = () => commit(look);
    lookButtons.push({button,look});
    presets.append(button);
  }

  for (const {key,name,choices:approved} of groups) {
    const choices = key === 'buttons' && saved?.buttons === 'outline'
      ? [...approved,['outline','Outline']] : approved;
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = name;
    group.append(legend);
    const row = document.createElement('div');
    row.className = 'appearance-choices';
    const buttons = choices.map(([value,caption]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pref-row';
      button.value = value;
      if (key === 'theme') {
        const swatch = document.createElement('span');
        swatch.className = 'appearance-swatch';
        swatch.dataset.palette = value;
        swatch.setAttribute('aria-hidden','true');
        button.append(swatch);
      }
      button.append(caption);
      button.onclick = () => commit({[key]:value});
      row.append(button);
      return button;
    });
    group.append(row);
    options.append(group);
    choicesByKey.set(key,buttons);
    const prior = saved?.[key];
    const restored = legacy[key]?.[prior] || prior;
    apply(key,choices.find(([value]) => value === restored)?.[0] ?? choices[0][0]);
  }
  updateLooks();

  trigger.onclick = () => {
    dialog.showModal();
    (presets.querySelector('[aria-pressed="true"]') || options.querySelector('button[aria-pressed="true"]')).focus();
  };
  dialog.addEventListener('close',() => trigger.focus({preventScroll:true}));
  dialog.addEventListener('keydown',event => {
    if (isBack(event)) {
      event.preventDefault();
      dialog.close();
    } else {
      const rows = [...dialog.querySelectorAll('.appearance-choices')].flatMap(
        row => splitRows([...row.children])
      );
      moveFocus([...rows,[back]],event);
    }
  });
}
