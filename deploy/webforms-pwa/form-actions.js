(function (global) {
  'use strict';

  var TEXT = {
    en: {
      saveDraft: 'Save draft',
      finalize: 'Finalize',
      send: 'Send',
      sending: 'Sending…',
      saving: 'Saving…',
      draft: 'Draft',
      ready: 'Ready to send',
      autoSaved: 'Auto-saved on this device',
      savedAt: 'Saved {time}',
      restored: 'Draft restored.',
      saveFailed: 'Could not save the draft.',
      finalizeNeeds: 'Complete required questions before finalizing.',
      sendNeeds: 'Complete required questions before sending.',
      validationMissing: '{count} required question(s) still need an answer.',
      sent: 'Form sent.',
      queued: 'Saved — will send when connected.',
      sendFailed: 'Could not send the form.',
      allForms: 'All forms',
      takePicture: 'Take picture',
      loading: 'Loading form…'
    },
    fa: {
      saveDraft: 'ذخیره پیش‌نویس',
      finalize: 'نهایی کردن',
      send: 'ارسال',
      sending: 'در حال ارسال…',
      saving: 'در حال ذخیره…',
      draft: 'پیش‌نویس',
      ready: 'آماده ارسال',
      autoSaved: 'به صورت خودکار ذخیره شد',
      savedAt: 'ذخیره شد {time}',
      restored: 'پیش‌نویس بازیابی شد.',
      saveFailed: 'ذخیره پیش‌نویس ممکن نشد.',
      finalizeNeeds: 'پیش از نهایی کردن، سوالات الزامی را تکمیل کنید.',
      sendNeeds: 'پیش از ارسال، سوالات الزامی را تکمیل کنید.',
      validationMissing: '{count} سوال الزامی هنوز پاسخ داده نشده است.',
      sent: 'فورم ارسال شد.',
      queued: 'ذخیره شد — با برگشت اتصال ارسال می‌شود.',
      sendFailed: 'ارسال فورم ممکن نشد.',
      allForms: 'همه فورم‌ها',
      takePicture: 'عکس گرفتن',
      loading: 'در حال بارگذاری فورم…'
    },
    ps: {
      saveDraft: 'ډراف خوندي کول',
      finalize: 'نهاییول',
      send: 'لېږل',
      sending: 'لېږل کېږي…',
      saving: 'خوندي کېږي…',
      draft: 'ډراف',
      ready: 'د لېږلو چمتو',
      autoSaved: 'په دې وسیله کې اتومات خوندي شو',
      savedAt: 'خوندي شو {time}',
      restored: 'ډراف بیرته راوړل شو.',
      saveFailed: 'ډراف خوندي نشو.',
      finalizeNeeds: 'د نهاییولو مخکې اړینې پوښتنې بشپړې کړئ.',
      sendNeeds: 'د لېږلو مخکې اړینې پوښتنې بشپړې کړئ.',
      validationMissing: '{count} اړینې پوښتنې لا ځواب نه لري.',
      sent: 'فورمه ولېږل شوه.',
      queued: 'خوندي شوه — د اتصال په راتلو سره به ولېږل شي.',
      sendFailed: 'فورمه ولېږدل نشوه.',
      allForms: 'ټولې فورمې',
      takePicture: 'عکس اخیستل',
      loading: 'فورمه بارېږي…'
    }
  };

  var state = {
    root: null,
    initialised: false,
    formInfoLoaded: false,
    projectId: '',
    xmlFormId: '',
    enketoId: '',
    st: '',
    formKey: '',
    formUrl: '',
    formName: '',
    uploadConfig: {},
    xmlDoc: null,
    portalUrl: '',
    portalToken: '',
    draftId: '',
    draftRecord: null,
    draftStatus: '',
    draftError: '',
    baselineXml: null,
    lastObservedXml: null,
    saveTimer: null,
    syncTimer: null,
    saving: false,
    saveAgain: false,
    sendingDraft: false,
    subscribed: false,
    returningAfterSend: false,
    toolbar: null,
    statusEl: null,
    buttons: null,
    formsLink: null,
    locale: 'en',
    lastLang: null,
    rtl: false,
    scanDirty: true,
    lastScan: 0,
    statusKind: '',
    statusMessage: '',
    savedAt: null,
    observer: null
  };

  function t(key, values) {
    var dict = TEXT[state.locale] || TEXT.en;
    var value = dict[key] || TEXT.en[key] || key;
    if (!values) return value;
    return value.replace(/\{(\w+)\}/g, function (_, name) {
      return values[name] != null ? String(values[name]) : '';
    });
  }

  function parseLanguage(raw) {
    var text = String(raw || '').toLowerCase();
    var tokens = text.split(/[^a-z]+/).filter(Boolean);
    var rtlCodes = {
      fa: true, prs: true, dar: true, dari: true, ps: true, pus: true,
      pushto: true, pashto: true, persian: true, farsi: true,
      ar: true, ara: true, arabic: true, ur: true, urd: true, urdu: true
    };
    var isRtl = tokens.some(function (token) { return !!rtlCodes[token]; }) ||
      /پشتو|پښتو|دری|دري|فارسی|پارسی|pashto|pushto|dari|persian|farsi/.test(text);
    var locale = 'en';
    if (tokens.some(function (token) {
      return token === 'ps' || token === 'pus' || token === 'pashto' || token === 'pushto';
    }) || /پشتو|پښتو/.test(text)) {
      locale = 'ps';
    } else if (tokens.some(function (token) {
      return token === 'fa' || token === 'prs' || token === 'dar' || token === 'dari' ||
        token === 'persian' || token === 'farsi';
    }) || /دری|دري|فارسی|پارسی/.test(text)) {
      locale = 'fa';
    }
    return { rtl: isRtl, locale: locale, known: tokens.length > 0 || !!text.trim() };
  }

  function defaultLocale() {
    var saved = '';
    try { saved = global.localStorage.getItem('odk-web-forms-locale') || ''; } catch (error) { saved = ''; }
    var raw = String(saved || global.navigator.language || 'en').toLowerCase();
    if (raw.indexOf('fa') === 0 || raw.indexOf('prs') === 0 || raw.indexOf('dar') === 0) return 'fa';
    if (raw.indexOf('ps') === 0 || raw.indexOf('pu') === 0) return 'ps';
    return 'en';
  }

  function hasRtlScript(text) {
    return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text || '');
  }

  function activeLanguage(root) {
    try {
      var value = root && root.getActiveLanguage ? root.getActiveLanguage() : null;
      if (value && typeof value === 'object' && !('language' in value) && 'value' in value) value = value.value;
      if (value && typeof value === 'object') return value.language || '';
      if (typeof value === 'string') return value;
    } catch (error) {
      // Fall back to no language.
    }
    return '';
  }

  function currentXml() {
    try {
      if (!state.root || !state.root.parent || !state.root.parent.instanceState) return '';
      return state.root.parent.instanceState.instanceXML || '';
    } catch (error) {
      return '';
    }
  }

  function normalizeRef(ref) {
    return String(ref || '').replace(/\[\d+\]/g, '').trim();
  }

  function parseXml(text) {
    try {
      return new DOMParser().parseFromString(text, 'text/xml');
    } catch (error) {
      return null;
    }
  }

  function findChildren(parent, name) {
    var out = [];
    if (!parent || !parent.children) return out;
    for (var i = 0; i < parent.children.length; i += 1) {
      var child = parent.children[i];
      if (child.localName === name) out.push(child);
    }
    return out;
  }

  function parseRef(ref) {
    var parts = [];
    String(ref || '').replace(/^\/+/, '').split('/').forEach(function (segment) {
      var match = segment.match(/^([^\[]+)(?:\[(\d+)\])?$/);
      if (!match) return;
      parts.push({ name: match[1], index: match[2] ? parseInt(match[2], 10) : null });
    });
    return parts;
  }

  function resolveXmlElement(doc, parts) {
    if (!doc || !doc.documentElement || !parts.length) return null;
    var current = doc.documentElement;
    if (current.localName !== parts[0].name) return null;
    for (var i = 1; i < parts.length; i += 1) {
      var children = findChildren(current, parts[i].name);
      if (!children.length) return null;
      var index = parts[i].index;
      current = index !== null ? (children[index - 1] || null) : children[0];
      if (!current) return null;
    }
    return current;
  }

  function resolveXmlValue(doc, ref) {
    var element = resolveXmlElement(doc, parseRef(ref));
    if (!element) return null;
    return element.textContent == null ? '' : element.textContent;
  }

  function countXmlInstances(doc, ref) {
    var parts = parseRef(ref);
    if (!parts.length) return 0;
    var last = parts[parts.length - 1];
    var parentParts = parts.slice(0, -1);
    var parent = parentParts.length ? resolveXmlElement(doc, parentParts) : doc.documentElement;
    if (!parent) return 0;
    return findChildren(parent, last.name).length;
  }

  function walkTree(root, callback) {
    var stack = [root];
    var guard = 0;
    while (stack.length && guard < 5000) {
      guard += 1;
      var node = stack.pop();
      if (!node) continue;
      callback(node);
      var children = [];
      try { children = node.getChildren ? node.getChildren() : []; } catch (error) { children = []; }
      if (children && children.length) {
        for (var i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
      }
    }
  }

  function scanForm() {
    var container = document.getElementById('forms-app');
    var questions = [];
    var root = null;
    if (!container) return { root: null, questions: questions };
    var app = container.__vue_app__;
    if (!app) return { root: null, questions: questions };
    var start = app._instance || (container._vnode && container._vnode.component);
    if (!start) return { root: null, questions: questions };
    var queue = [start];
    var seen = new Set();
    var guard = 0;
    while (queue.length && guard < 6000) {
      guard += 1;
      var inst = queue.shift();
      if (!inst || seen.has(inst)) continue;
      seen.add(inst);
      var name = '';
      try {
        if (inst.type && typeof inst.type === 'object') name = inst.type.__name || inst.type.name || '';
        else if (typeof inst.type === 'string') name = inst.type;
      } catch (error) {
        name = '';
      }
      if (name === 'FormQuestion' && inst.props && inst.props.question) {
        var question = inst.props.question;
        questions.push({
          question: question,
          el: (inst.subTree && inst.subTree.el) || null,
          component: inst
        });
        if (!root && question.root && typeof question.root.prepareInstancePayload === 'function') {
          root = question.root;
        }
      }
      var walkVNode = function (node) {
        if (!node) return;
        if (node.component && !seen.has(node.component)) queue.push(node.component);
        if (Array.isArray(node.children)) {
          for (var i = 0; i < node.children.length; i += 1) {
            var child = node.children[i];
            if (child && typeof child === 'object') walkVNode(child);
          }
        }
        if (node.component && node.component.subTree) walkVNode(node.component.subTree);
      };
      if (inst.subTree) walkVNode(inst.subTree);
      if (inst.vnode) walkVNode(inst.vnode);
    }
    return { root: root, questions: questions };
  }

  function cameraLabel() {
    return t('takePicture');
  }

  function refreshCameraLabels() {
    var buttons = document.querySelectorAll('[data-mandi-camera-button]');
    for (var i = 0; i < buttons.length; i += 1) {
      var span = buttons[i].querySelector('span');
      if (span && span.textContent !== cameraLabel()) span.textContent = cameraLabel();
      if (buttons[i].getAttribute('aria-label') !== cameraLabel()) buttons[i].setAttribute('aria-label', cameraLabel());
    }
  }

  function applyCameraOnlyToControl(control, config) {
    if (!control) return;
    if (!control.classList.contains('mandi-camera-only')) control.classList.add('mandi-camera-only');
    var inputs = control.querySelectorAll('input[type="file"]');
    var captureValue = config.front ? 'user' : 'environment';
    for (var i = 0; i < inputs.length; i += 1) {
      if (inputs[i].getAttribute('capture') !== captureValue) inputs[i].setAttribute('capture', captureValue);
      if (inputs[i].getAttribute('accept') !== 'image/*') inputs[i].setAttribute('accept', 'image/*');
    }
    var takeButton = control.querySelector('.take-picture-button');
    var chooseButton = control.querySelector('.choose-image-button');
    if (takeButton && chooseButton) {
      chooseButton.style.display = 'none';
    } else if (!takeButton && chooseButton) {
      chooseButton.classList.remove('choose-image-button');
      chooseButton.classList.add('take-picture-button', 'mandi-camera-button');
      chooseButton.setAttribute('data-mandi-camera-button', '1');
      chooseButton.setAttribute('aria-label', cameraLabel());
      var span = chooseButton.querySelector('span');
      if (span) span.textContent = cameraLabel();
      var svg = chooseButton.querySelector('svg');
      if (svg) {
        svg.innerHTML = '<path d="M9,3L7.17,5H4A2,2 0 0,0 2,7V19A2,2 0 0,0 4,21H20A2,2 0 0,0 22,19V7A2,2 0 0,0 20,5H16.83L15,3H9M12,18A5,5 0 0,1 7,13A5,5 0 0,1 12,8A5,5 0 0,1 17,13A5,5 0 0,1 12,18M12,10A3,3 0 0,0 9,13A3,3 0 0,0 12,16A3,3 0 0,0 15,13A3,3 0 0,0 12,10Z"/>';
      }
    } else if (!takeButton && !chooseButton) {
      var fileInput = control.querySelector('input[type="file"]');
      if (fileInput) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'p-button p-component take-picture-button mandi-camera-button';
        button.setAttribute('data-mandi-camera-button', '1');
        button.setAttribute('aria-label', cameraLabel());
        var text = document.createElement('span');
        text.textContent = cameraLabel();
        button.appendChild(text);
        button.addEventListener('click', function () { fileInput.click(); });
        var header = control.querySelector('.upload-control-header');
        if (header) header.appendChild(button);
      }
    }
    var placeholder = control.querySelector('.placeholder');
    if (placeholder && placeholder.style.display !== 'none') placeholder.style.display = 'none';
    var dropZone = control.querySelector('.drag-and-drop');
    if (dropZone && dropZone.getAttribute('data-mandi-camera-guard') !== '1') {
      dropZone.setAttribute('data-mandi-camera-guard', '1');
      ['dragenter', 'dragover', 'drop'].forEach(function (type) {
        dropZone.addEventListener(type, function (event) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }, true);
      });
    }
  }

  function applyCameraOnly(scan) {
    if (!state.uploadConfig || !Object.keys(state.uploadConfig).length) return;
    var questions = (scan && scan.questions) || [];
    for (var i = 0; i < questions.length; i += 1) {
      var entry = questions[i];
      var question = entry.question;
      if (!question || question.nodeType !== 'upload') continue;
      var ref = '';
      try { ref = normalizeRef(question.contextReference()); } catch (error) { ref = ''; }
      var config = state.uploadConfig[ref];
      if (!config) continue;
      var rootEl = entry.el;
      if (!rootEl) continue;
      var control = rootEl.classList && rootEl.classList.contains('upload-control')
        ? rootEl
        : rootEl.querySelector('.upload-control');
      if (control) applyCameraOnlyToControl(control, config);
    }
    refreshCameraLabels();
  }

  function applyDirAuto(scope) {
    var selector = [
      'input:not([type])',
      'input[type="text"]',
      'input[type="search"]',
      'input[type="email"]',
      'input[type="url"]',
      'input[type="tel"]',
      'textarea',
      'select',
      '[contenteditable="true"]',
      '[role="combobox"]',
      '.p-dropdown-label',
      '.p-select-label'
    ].join(',');
    var root = scope || document;
    var nodes;
    try { nodes = root.querySelectorAll(selector); } catch (error) { return; }
    for (var i = 0; i < nodes.length; i += 1) {
      if (nodes[i].getAttribute('dir') !== 'auto') nodes[i].setAttribute('dir', 'auto');
    }
  }

  function syncNativeSendButtons() {
    var buttons = document.querySelectorAll('#forms-app button.align-right');
    for (var i = 0; i < buttons.length; i += 1) {
      var label = String(buttons[i].textContent || '').trim().toLowerCase();
      var isSend = label === 'send';
      if (isSend) {
        buttons[i].style.display = 'none';
        buttons[i].setAttribute('data-mandi-native-send', '1');
      } else if (buttons[i].getAttribute('data-mandi-native-send') === '1') {
        buttons[i].style.display = '';
        buttons[i].removeAttribute('data-mandi-native-send');
      }
    }
  }

  function updateDirection(root, languageOverride) {
    var raw = languageOverride != null ? languageOverride : activeLanguage(root);
    var info = parseLanguage(raw);
    var rtl = info.rtl;
    if (!String(raw || '').trim()) {
      var sample = '';
      var heading = document.querySelector('#forms-app h1');
      if (heading) sample += heading.textContent || '';
      var label = document.querySelector('#forms-app .question-container label');
      if (label) sample += ' ' + (label.textContent || '');
      if (hasRtlScript(sample)) rtl = true;
    }
    state.rtl = rtl;
    if (info.locale !== 'en' || info.rtl || info.known) {
      if (info.locale !== 'en') state.locale = info.locale;
      else state.locale = defaultLocale();
    }
    var dir = rtl ? 'rtl' : 'ltr';
    if (document.documentElement.getAttribute('dir') !== dir) {
      document.documentElement.setAttribute('dir', dir);
    }
    var docLang = info.locale !== 'en' ? info.locale : (info.known ? 'en' : state.locale);
    if (document.documentElement.getAttribute('lang') !== docLang) {
      document.documentElement.setAttribute('lang', docLang);
    }
    document.documentElement.classList.toggle('mandi-form-rtl', rtl);
    applyDirAuto(document);
    refreshCameraLabels();
    updateToolbarText();
  }

  function readPortalContext() {
    try {
      var portal = global.sessionStorage.getItem('mandi-portal-url') || '';
      if (portal.indexOf('/f/collect/') === 0) {
        state.portalUrl = portal;
        var match = portal.match(/^\/f\/collect\/([^/?#]+)/);
        if (match) state.portalToken = decodeURIComponent(match[1]);
      }
    } catch (error) {
      state.portalUrl = '';
    }
  }

  function injectStyles() {
    if (document.getElementById('mandi-form-actions-style')) return;
    var style = document.createElement('style');
    style.id = 'mandi-form-actions-style';
    style.textContent = [
      '#mandi-form-actions{position:fixed;left:0;right:0;bottom:0;z-index:99999;background:#fff;border-top:1px solid #dbe5e1;box-shadow:0 -4px 18px rgba(0,0,0,.12);padding:8px 12px calc(8px + env(safe-area-inset-bottom));font:14px/1.35 system-ui,-apple-system,sans-serif;color:#14201d;direction:inherit}',
      '#mandi-form-actions .mandi-action-inner{max-width:760px;margin:0 auto}',
      '#mandi-form-actions .mandi-action-status-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px}',
      '#mandi-form-actions .mandi-action-status{font-size:12px;color:#5b6b66;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#mandi-form-actions .mandi-action-status.error{color:#9d2c22;font-weight:600}',
      '#mandi-form-actions .mandi-action-forms{color:#0f5b4c;font-size:12px;font-weight:700;text-decoration:none;padding:4px 9px;border-radius:999px;background:#e7f3ef;white-space:nowrap}',
      '#mandi-form-actions .mandi-action-buttons{display:flex;gap:8px}',
      '#mandi-form-actions .mandi-action-btn{flex:1 1 0;min-height:42px;border-radius:12px;border:1px solid #0f5b4c;background:#fff;color:#0f5b4c;font:700 13px/1.2 system-ui,sans-serif;padding:8px 6px;cursor:pointer}',
      '#mandi-form-actions .mandi-action-btn.primary{background:#0f5b4c;color:#fff}',
      '#mandi-form-actions .mandi-action-btn:disabled{opacity:.6;cursor:default}',
      'body{padding-bottom:calc(116px + env(safe-area-inset-bottom))!important}',
      '#mandi-portal-back{display:none!important}',
      '#mandi-offline-queue{bottom:calc(118px + env(safe-area-inset-bottom))!important}',
      '.mandi-camera-only .drag-and-drop{cursor:default}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function injectToolbar() {
    if (state.toolbar || !document.body) return;
    injectStyles();
    var bar = document.createElement('div');
    bar.id = 'mandi-form-actions';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Form actions');
    var inner = document.createElement('div');
    inner.className = 'mandi-action-inner';
    var statusRow = document.createElement('div');
    statusRow.className = 'mandi-action-status-row';
    var status = document.createElement('span');
    status.className = 'mandi-action-status';
    status.setAttribute('role', 'status');
    statusRow.appendChild(status);
    if (state.portalUrl) {
      var link = document.createElement('a');
      link.className = 'mandi-action-forms';
      link.href = state.portalUrl;
      link.textContent = '☰ ' + t('allForms');
      statusRow.appendChild(link);
      state.formsLink = link;
    }
    inner.appendChild(statusRow);
    var buttons = document.createElement('div');
    buttons.className = 'mandi-action-buttons';
    function makeButton(action, label, primary) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'mandi-action-btn' + (primary ? ' primary' : '');
      button.setAttribute('data-action', action);
      button.textContent = label;
      buttons.appendChild(button);
      return button;
    }
    var saveButton = makeButton('save', t('saveDraft'), false);
    var finalizeButton = makeButton('finalize', t('finalize'), false);
    var sendButton = makeButton('send', t('send'), true);
    inner.appendChild(buttons);
    bar.appendChild(inner);
    document.body.appendChild(bar);
    state.toolbar = bar;
    state.statusEl = status;
    state.buttons = { save: saveButton, finalize: finalizeButton, send: sendButton };
    saveButton.addEventListener('click', function () { onSaveClicked(); });
    finalizeButton.addEventListener('click', function () { onFinalizeClicked(); });
    sendButton.addEventListener('click', function () { onSendClicked(); });
    updateToolbarText();
  }

  function updateToolbarText() {
    if (!state.buttons) return;
    if (state.sendingDraft) {
      state.buttons.save.textContent = t('saveDraft');
      state.buttons.finalize.textContent = t('finalize');
      state.buttons.send.textContent = t('sending');
    } else {
      state.buttons.save.textContent = t('saveDraft');
      state.buttons.finalize.textContent = t('finalize');
      state.buttons.send.textContent = t('send');
    }
    if (state.formsLink) state.formsLink.textContent = '☰ ' + t('allForms');
  }

  function setButtonsBusy(busy) {
    if (!state.buttons) return;
    var disabled = !!busy;
    state.buttons.save.disabled = disabled;
    state.buttons.finalize.disabled = disabled;
    state.buttons.send.disabled = disabled;
  }

  function formatTime(timestamp) {
    if (!timestamp) return '';
    try {
      return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (error) {
      return '';
    }
  }

  function renderStatus() {
    if (!state.statusEl) return;
    var text = '';
    if (state.sendingDraft) text = t('sending');
    else if (state.saving) text = t('saving');
    else if (state.statusKind === 'error') text = state.statusMessage || t('saveFailed');
    else if (state.statusKind === 'sending') text = t('sending');
    else if (state.statusKind === 'queued') text = t('queued');
    else if (state.statusKind === 'sent') text = t('sent');
    else if (state.statusKind === 'ready') {
      text = t('ready') + (state.savedAt ? ' · ' + t('savedAt', { time: formatTime(state.savedAt) }) : '');
    } else if (state.statusKind === 'draft') {
      text = t('draft') + (state.savedAt ? ' · ' + t('savedAt', { time: formatTime(state.savedAt) }) : '');
    } else {
      text = state.statusMessage || t('loading');
    }
    if (state.statusEl.textContent !== text) state.statusEl.textContent = text;
    state.statusEl.classList.toggle('error', state.statusKind === 'error');
  }

  function setStatus(kind, message) {
    state.statusKind = kind || '';
    state.statusMessage = message || '';
    renderStatus();
  }

  function showToast(message) {
    var toast = document.getElementById('mandi-form-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'mandi-form-toast';
      toast.setAttribute('role', 'status');
      toast.style.cssText = 'position:fixed;left:50%;bottom:calc(126px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:100001;background:#14201d;color:#fff;padding:9px 15px;border-radius:999px;font:600 12.5px/1.4 system-ui,sans-serif;max-width:calc(100vw - 32px);text-align:center;box-shadow:0 4px 18px rgba(0,0,0,.25);';
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.display = 'block';
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { toast.style.display = 'none'; }, 3500);
  }

  function fetchResponse(url) {
    return fetch(url, { credentials: 'same-origin' }).catch(async function () {
      if (global.caches) {
        try {
          var cache = await caches.open('mandi-webforms-v2');
          var cached = await cache.match(url);
          if (cached) return cached;
        } catch (error) {
          // fall through
        }
      }
      throw new Error('offline');
    });
  }

  function parseUploadConfig(doc) {
    var configs = {};
    if (!doc) return configs;
    var elements = doc.getElementsByTagName('*');
    for (var i = 0; i < elements.length; i += 1) {
      var element = elements[i];
      if (element.localName !== 'upload') continue;
      var ref = element.getAttribute('ref') || element.getAttribute('nodeset') || '';
      if (!ref) continue;
      var appearance = String(element.getAttribute('appearance') || '').toLowerCase();
      var tokens = appearance.split(/\s+/);
      var camera = tokens.indexOf('new') >= 0 || tokens.indexOf('new-front') >= 0 || tokens.indexOf('front') >= 0;
      if (!camera) continue;
      configs[normalizeRef(ref)] = {
        front: tokens.indexOf('new-front') >= 0 || tokens.indexOf('front') >= 0
      };
    }
    return configs;
  }

  async function loadFormInfo() {
    var url = new URL(global.location.href);
    var st = url.searchParams.get('st') || '';
    var parts = url.pathname.split('/').filter(Boolean);
    var enketoId = '';
    var projectId = '';
    var xmlFormId = '';
    if (parts[0] === 'f' && parts[1]) enketoId = decodeURIComponent(parts[1]);
    if (parts[0] === 'projects' && parts[1] && parts[2] === 'forms' && parts[3]) {
      projectId = decodeURIComponent(parts[1]);
      xmlFormId = decodeURIComponent(parts[3]);
    }
    var name = '';
    if (enketoId && st) {
      try {
        var metaUrl = '/v1/form-links/' + encodeURIComponent(enketoId) +
          '/form?st=' + encodeURIComponent(st);
        var metaResponse = await fetchResponse(metaUrl);
        if (metaResponse && metaResponse.ok) {
          var meta = await metaResponse.json();
          projectId = projectId || meta.projectId || '';
          xmlFormId = xmlFormId || meta.xmlFormId || '';
          name = meta.name || '';
        }
      } catch (error) {
        // Keep going with URL-derived identifiers.
      }
    }
    var doc = null;
    if (projectId && xmlFormId) {
      try {
        var xmlUrl = '/v1/projects/' + encodeURIComponent(projectId) +
          '/forms/' + encodeURIComponent(xmlFormId) + '.xml' +
          (st ? '?st=' + encodeURIComponent(st) : '');
        var xmlResponse = await fetchResponse(xmlUrl);
        if (xmlResponse && xmlResponse.ok) {
          var xmlText = await xmlResponse.text();
          doc = parseXml(xmlText);
        }
      } catch (error) {
        doc = null;
      }
    }
    state.enketoId = enketoId;
    state.st = st;
    state.projectId = String(projectId || '');
    state.xmlFormId = String(xmlFormId || '');
    state.formKey = state.projectId + ':' + state.xmlFormId + ':' + state.st;
    state.formUrl = url.pathname + url.search;
    var heading = document.querySelector('#forms-app h1');
    state.formName = name || (heading && heading.textContent.trim()) || document.title;
    state.xmlDoc = doc;
    state.uploadConfig = parseUploadConfig(doc);
    state.formInfoLoaded = true;
  }

  function getDraftIdFromHash() {
    var hash = String(global.location.hash || '').replace(/^#/, '');
    if (!hash) return '';
    try {
      return new URLSearchParams(hash).get('mandi-draft') || '';
    } catch (error) {
      var match = hash.match(/(?:^|&)mandi-draft=([^&]+)/);
      return match ? decodeURIComponent(match[1]) : '';
    }
  }

  function xmlTextValues(xml) {
    var set = new Set();
    if (!xml) return set;
    try {
      var doc = parseXml(xml);
      if (!doc) return set;
      var elements = doc.getElementsByTagName('*');
      for (var i = 0; i < elements.length; i += 1) {
        var element = elements[i];
        var hasElementChild = false;
        for (var j = 0; j < element.children.length; j += 1) {
          hasElementChild = true;
          break;
        }
        if (hasElementChild) continue;
        var value = (element.textContent || '').trim();
        if (value) set.add(value);
      }
    } catch (error) {
      // Best-effort attachment reference detection.
    }
    return set;
  }

  async function capturePayload(root, existingRecord, prebuiltPayload) {
    if (!root || typeof root.prepareInstancePayload !== 'function') {
      throw new Error(t('loading'));
    }
    var payload = prebuiltPayload || await root.prepareInstancePayload({ payloadType: 'monolithic' });
    var data = payload && payload.data && payload.data[0];
    if (!data || !data.instanceFile) throw new Error('The form could not be prepared.');
    var xml = await data.instanceFile.text();
    var referenced = xmlTextValues(xml);
    var attachments = {};
    var existingAttachments = (existingRecord && existingRecord.attachments) || [];
    for (var i = 0; i < existingAttachments.length; i += 1) {
      var old = existingAttachments[i];
      if (old && old.name && referenced.has(old.name)) attachments[old.name] = old;
    }
    var dirtyFiles = data.attachments || [];
    var dirtyAttachmentNames = [];
    for (var j = 0; j < dirtyFiles.length; j += 1) {
      var file = dirtyFiles[j];
      if (!file || !file.name) continue;
      var buffer = await file.arrayBuffer();
      dirtyAttachmentNames.push(file.name);
      attachments[file.name] = {
        name: file.name,
        type: file.type || 'application/octet-stream',
        data: buffer
      };
    }
    return {
      xml: xml,
      attachments: Object.keys(attachments).map(function (key) { return attachments[key]; }),
      status: payload.status,
      violations: payload.violations || [],
      instanceId: global.MandiDrafts.parseInstanceId(xml),
      dirtyAttachmentNames: dirtyAttachmentNames
    };
  }

  function buildDraftRecord(captured, options) {
    var existing = state.draftRecord || null;
    var now = Date.now();
    var status = options && options.status
      ? options.status
      : (existing && existing.status) || 'draft';
    var sameXml = !!(existing && existing.xml === captured.xml);
    var sentPrimary = !!(existing && existing.sentPrimary && sameXml);
    var currentAttachmentNames = (captured.attachments || []).map(function (item) { return item && item.name; });
    var dirtyNames = (captured.dirtyAttachmentNames || []);
    var uploadedAttachments = sameXml && existing && Array.isArray(existing.uploadedAttachments)
      ? existing.uploadedAttachments.filter(function (name) {
        return currentAttachmentNames.indexOf(name) >= 0 && dirtyNames.indexOf(name) < 0;
      })
      : [];
    var deviceId = (existing && existing.deviceId) ||
      (global.MandiDrafts.getDeviceId ? global.MandiDrafts.getDeviceId() : '');
    return {
      id: state.draftId || (existing && existing.id) || global.MandiDrafts.createId(),
      portalToken: state.portalToken || (existing && existing.portalToken) || null,
      formKey: state.formKey || (existing && existing.formKey) || '',
      formUrl: state.formUrl || (existing && existing.formUrl) || (global.location.pathname + global.location.search),
      formName: state.formName || (existing && existing.formName) || document.title,
      projectId: state.projectId || (existing && existing.projectId) || '',
      xmlFormId: state.xmlFormId || (existing && existing.xmlFormId) || '',
      enketoId: state.enketoId || (existing && existing.enketoId) || '',
      st: state.st || (existing && existing.st) || '',
      status: status,
      xml: captured.xml,
      attachments: captured.attachments,
      instanceId: captured.instanceId || (existing && existing.instanceId) || '',
      createdAt: (existing && existing.createdAt) || now,
      updatedAt: now,
      lastError: options && options.clearError
        ? ''
        : (sameXml && existing ? (existing.lastError || '') : ''),
      sentPrimary: sentPrimary,
      deviceId: deviceId,
      attempts: sameXml && existing ? (existing.attempts || 0) : 0,
      lastAttemptAt: sameXml && existing ? (existing.lastAttemptAt || 0) : 0,
      nextAttemptAt: sameXml && existing ? (existing.nextAttemptAt || 0) : 0,
      uploadedAttachments: uploadedAttachments,
      queued: !!(sameXml && existing && existing.queued),
      waitingForConnection: !!(sameXml && existing && existing.waitingForConnection),
      sendLockOwner: (existing && existing.sendLockOwner) || null,
      sendLockUntil: (existing && existing.sendLockUntil) || 0
    };
  }

  async function saveDraft(options) {
    options = options || {};
    if (!global.MandiDrafts || !state.root || state.sendingDraft || state.returningAfterSend) return null;
    if (state.saving) {
      state.saveAgain = true;
      return null;
    }
    state.saving = true;
    if (options.userInitiated) {
      setButtonsBusy(true);
      updateToolbarText();
      renderStatus();
    }
    try {
      var captured = options.captured || await capturePayload(state.root, state.draftRecord, options.payload);
      if (!options.force && !state.draftRecord && captured.xml === state.baselineXml &&
          (!captured.attachments || !captured.attachments.length)) {
        return null;
      }
      if (!options.force && !options.userInitiated && state.draftRecord &&
          captured.xml === state.draftRecord.xml &&
          (captured.attachments || []).length === (state.draftRecord.attachments || []).length) {
        return null;
      }
      var existingBefore = state.draftRecord;
      var record = buildDraftRecord(captured, options);
      var stored = null;
      if (global.MandiDrafts.saveDraftRecord) {
        stored = await global.MandiDrafts.saveDraftRecord(record, {
          isNew: !existingBefore,
          skipIfUnchanged: !options.force && !options.userInitiated &&
            !(captured.dirtyAttachmentNames && captured.dirtyAttachmentNames.length)
        });
      } else {
        await global.MandiDrafts.putDraft(record);
        stored = record;
      }
      if (!stored) {
        state.draftRecord = null;
        state.draftStatus = '';
        state.draftId = global.MandiDrafts.createId();
        if (existingBefore && existingBefore.status === 'ready') {
          setStatus('sent', t('sent'));
          showToast(t('sent'));
          scheduleReturnAfterBackgroundSend();
        }
        renderStatus();
        return null;
      }
      record = stored;
      state.draftId = record.id;
      state.draftRecord = record;
      state.draftStatus = record.status;
      state.savedAt = record.updatedAt;
      state.lastObservedXml = captured.xml;
      state.draftError = '';
      if (!options.silent) {
        if (record.status === 'ready' && isDraftLockActive(record)) setStatus('sending', '');
        else if (record.status === 'ready' && record.waitingForConnection) setStatus('queued', '');
        else setStatus(record.status === 'ready' ? 'ready' : 'draft', '');
      }
      global.MandiDrafts.notifyChanged();
      return record;
    } catch (error) {
      state.draftError = error && error.message ? error.message : String(error);
      if (!options.silent) {
        setStatus('error', t('saveFailed') + ': ' + state.draftError);
        showToast(t('saveFailed'));
      }
      throw error;
    } finally {
      state.saving = false;
      if (options.userInitiated) {
        setButtonsBusy(state.sendingDraft);
        updateToolbarText();
      }
      renderStatus();
      if (state.saveAgain) {
        state.saveAgain = false;
        if (!state.sendingDraft) saveDraft({ silent: true }).catch(function () {});
      }
    }
  }

  async function restoreDraftValues(root, record) {
    if (!root || !record || !record.xml) return false;
    var doc = parseXml(record.xml);
    if (!doc) return false;
    for (var pass = 0; pass < 6; pass += 1) {
      var ranges = [];
      walkTree(root, function (node) {
        if (node && node.nodeType && String(node.nodeType).indexOf('repeat-range:') === 0) ranges.push(node);
      });
      var changed = false;
      for (var i = 0; i < ranges.length; i += 1) {
        var range = ranges[i];
        var ref = '';
        try { ref = range.contextReference(); } catch (error) { ref = ''; }
        if (!ref) continue;
        var desired = countXmlInstances(doc, ref);
        var current = 0;
        try { current = range.getChildren().length; } catch (error) { current = 0; }
        if (desired > current) {
          try {
            var violations = range.addInstances(range.getLastIndex(), desired - current);
            if (!violations || !violations.length) {
              changed = true;
              break;
            }
          } catch (error) {
            // Continue restoring whatever values can be restored.
          }
        }
      }
      if (!changed) break;
      await new Promise(function (resolve) { setTimeout(resolve, 40); });
    }
    await new Promise(function (resolve) { setTimeout(resolve, 60); });

    var attachments = {};
    var list = record.attachments || [];
    for (var a = 0; a < list.length; a += 1) {
      if (list[a] && list[a].name) attachments[list[a].name] = list[a];
    }
    var nodes = [];
    walkTree(root, function (node) {
      if (!node || !node.contextReference) return;
      var type = node.nodeType;
      if (type === 'input' || type === 'select' || type === 'upload' || type === 'range' ||
          type === 'rank' || type === 'model-value' || type === 'trigger') {
        nodes.push(node);
      }
    });
    for (var n = 0; n < nodes.length; n += 1) {
      var node = nodes[n];
      var reference = '';
      try { reference = node.contextReference(); } catch (error) { continue; }
      if (!reference) continue;
      var value = resolveXmlValue(doc, reference);
      if (value === null) continue;
      if (node.nodeType === 'upload') {
        var filename = String(value).trim();
        if (!filename) {
          try {
            if (node.getInstanceValue && node.getInstanceValue()) node.setValue(null);
          } catch (error) { /* ignore */ }
          continue;
        }
        var attachment = attachments[filename];
        if (!attachment) continue;
        try {
          var file = new File([attachment.data], filename, {
            type: attachment.type || 'application/octet-stream'
          });
          node.setValue(file);
          await new Promise(function (resolve) { setTimeout(resolve, 2); });
        } catch (error) {
          // Ignore a single attachment restore error.
        }
      } else {
        try {
          if (typeof node.setEncodedValue === 'function') node.setEncodedValue(String(value));
          else if (typeof node.setValue === 'function') node.setValue(String(value));
        } catch (error) {
          // Readonly/calculated nodes may reject writes.
        }
      }
    }
    await new Promise(function (resolve) { setTimeout(resolve, 80); });
    return true;
  }

  function isDraftLockActive(record) {
    return !!(record && record.sendLockUntil && record.sendLockUntil > Date.now());
  }

  function applyDraftRecordStatus(record) {
    if (!record) return;
    state.draftRecord = record;
    state.draftStatus = record.status || 'draft';
    if (record.updatedAt) state.savedAt = record.updatedAt;
    if (record.status === 'ready') {
      if (isDraftLockActive(record)) setStatus('sending', '');
      else if (record.waitingForConnection) setStatus('queued', '');
      else if (record.lastError) setStatus('error', t('sendFailed') + ': ' + record.lastError);
      else setStatus('ready', '');
    } else if (record.lastError) {
      setStatus('error', record.lastError);
    } else {
      setStatus('draft', '');
    }
    renderStatus();
  }

  function scheduleReturnAfterBackgroundSend() {
    if (state.returningAfterSend) return;
    state.returningAfterSend = true;
    setButtonsBusy(true);
    updateToolbarText();
    setTimeout(function () {
      if (state.portalUrl) global.location.href = state.portalUrl;
      else global.location.reload();
    }, 900);
  }

  async function syncDraftFromStore() {
    if (!state.initialised || state.saving || state.sendingDraft || !state.draftId) return;
    var record = null;
    try { record = await global.MandiDrafts.getDraft(state.draftId); } catch (error) { return; }
    if (!record) {
      var previous = state.draftRecord;
      var previousWasReady = !!(previous && (previous.status === 'ready' || isDraftLockActive(previous)));
      state.draftRecord = null;
      state.draftStatus = '';
      state.draftError = '';
      state.draftId = global.MandiDrafts.createId();
      if (previousWasReady && !state.returningAfterSend) {
        setStatus('sent', t('sent'));
        showToast(t('sent'));
        scheduleReturnAfterBackgroundSend();
      } else {
        setStatus('draft', '');
      }
      renderStatus();
      return;
    }
    if (state.draftRecord &&
        record.updatedAt === state.draftRecord.updatedAt &&
        record.status === state.draftRecord.status &&
        (record.sendLockUntil || 0) === (state.draftRecord.sendLockUntil || 0) &&
        !!record.waitingForConnection === !!state.draftRecord.waitingForConnection &&
        (record.lastError || '') === (state.draftRecord.lastError || '')) {
      return;
    }
    applyDraftRecordStatus(record);
  }

  function subscribeDraftUpdates() {
    if (state.subscribed || !global.MandiDrafts || !global.MandiDrafts.subscribe) return;
    state.subscribed = true;
    try {
      global.MandiDrafts.subscribe(function () { syncDraftFromStore(); });
    } catch (error) {
      state.subscribed = false;
    }
  }

  async function maybeRestoreDraft() {
    var draftId = getDraftIdFromHash();
    if (!draftId) {
      state.draftId = global.MandiDrafts.createId();
      return;
    }
    var record = await global.MandiDrafts.getDraft(draftId);
    if (!record) {
      state.draftId = global.MandiDrafts.createId();
      return;
    }
    state.draftId = record.id;
    state.draftRecord = record;
    state.draftStatus = record.status || 'draft';
    if (!state.projectId && record.projectId) state.projectId = record.projectId;
    if (!state.xmlFormId && record.xmlFormId) state.xmlFormId = record.xmlFormId;
    if (!state.enketoId && record.enketoId) state.enketoId = record.enketoId;
    if (!state.st && record.st) state.st = record.st;
    if (!state.formName && record.formName) state.formName = record.formName;
    if (!state.formKey) state.formKey = record.formKey || (state.projectId + ':' + state.xmlFormId + ':' + state.st);
    if (record.portalToken && !state.portalToken) state.portalToken = record.portalToken;
    var restored = await restoreDraftValues(state.root, record);
    if (restored) {
      state.savedAt = record.updatedAt || null;
      showToast(t('restored'));
      applyDraftRecordStatus(record);
    } else {
      setStatus('error', t('saveFailed'));
    }
  }

  function showValidation(payload) {
    var count = payload && payload.violations ? payload.violations.length : 0;
    var message = t('validationMissing', { count: count || '?' });
    setStatus('error', message);
    showToast(message);
    try {
      if (state.root && typeof state.root.navigateToFirstViolation === 'function') {
        state.root.navigateToFirstViolation();
      }
    } catch (error) {
      // Validation message is still shown.
    }
  }

  async function onSaveClicked() {
    if (!state.initialised || state.sendingDraft || state.returningAfterSend) return;
    if (isDraftLockActive(state.draftRecord)) {
      showToast(t('sending'));
      return;
    }
    try {
      await saveDraft({ status: 'draft', userInitiated: true, clearError: true });
      showToast(t('autoSaved'));
      renderStatus();
    } catch (error) {
      // saveDraft already shows an error.
    }
  }

  async function onFinalizeClicked() {
    if (!state.initialised || state.sendingDraft || state.returningAfterSend) return;
    if (isDraftLockActive(state.draftRecord)) {
      showToast(t('sending'));
      return;
    }
    setButtonsBusy(true);
    updateToolbarText();
    renderStatus();
    try {
      var payload = await state.root.prepareInstancePayload({ payloadType: 'monolithic' });
      if (!payload || payload.status !== 'ready') {
        showValidation(payload);
        return;
      }
      var captured = await capturePayload(state.root, state.draftRecord, payload);
      var saved = await saveDraft({ captured: captured, payload: payload, status: 'ready', silent: true, force: true });
      if (!saved) return;
      state.draftRecord = saved;
      state.draftStatus = 'ready';
      setStatus('ready', '');
      showToast(t('ready'));
      try {
        await global.MandiDrafts.registerBackgroundSend();
      } catch (error) {
        // The draft stays ready and can still be sent manually.
      }
    } catch (error) {
      setStatus('error', t('saveFailed') + ': ' + (error && error.message ? error.message : String(error)));
      showToast(t('finalizeNeeds'));
    } finally {
      setButtonsBusy(state.sendingDraft);
      updateToolbarText();
      renderStatus();
    }
  }

  async function onSendClicked() {
    if (!state.initialised || state.sendingDraft || state.returningAfterSend) return;
    if (isDraftLockActive(state.draftRecord)) {
      setStatus('sending', '');
      showToast(t('sending'));
      return;
    }
    setButtonsBusy(true);
    try {
      var payload = await state.root.prepareInstancePayload({ payloadType: 'monolithic' });
      if (!payload || payload.status !== 'ready') {
        setButtonsBusy(false);
        updateToolbarText();
        showValidation(payload);
        return;
      }
      var captured = await capturePayload(state.root, state.draftRecord, payload);
      var record = await saveDraft({
        captured: captured,
        payload: payload,
        status: 'ready',
        silent: true,
        force: true
      });
      if (!record) record = state.draftRecord;
      if (!record) return;
      state.sendingDraft = true;
      updateToolbarText();
      renderStatus();
      var result = await global.MandiDrafts.sendDraft(record);
      if (result && result.busy) {
        state.sendingDraft = false;
        setButtonsBusy(false);
        updateToolbarText();
        setStatus('sending', '');
        showToast(t('sending'));
        return;
      }
      state.sendingDraft = false;
      state.draftRecord = null;
      state.draftStatus = '';
      state.draftId = null;
      var queued = !!(result && result.queued);
      showToast(queued ? t('queued') : t('sent'));
      setStatus(queued ? 'queued' : 'sent', queued ? t('queued') : t('sent'));
      scheduleReturnAfterBackgroundSend();
    } catch (error) {
      state.sendingDraft = false;
      setButtonsBusy(false);
      updateToolbarText();
      var latest = null;
      try { latest = await global.MandiDrafts.getDraft(state.draftId); } catch (ignored) { /* ignore */ }
      state.draftRecord = latest;
      if (latest && latest.status === 'ready' && latest.waitingForConnection) {
        setStatus('queued', '');
        showToast(t('queued'));
      } else {
        setStatus('error', t('sendFailed') + ': ' + (error && error.message ? error.message : String(error)));
        showToast(t('sendFailed'));
      }
      if (latest && latest.status === 'ready') {
        try { global.MandiDrafts.registerBackgroundSend({ flush: false }); } catch (ignored) { /* ignore */ }
      }
    }
  }

  function scheduleSave(delay) {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
      if (!state.root || !state.initialised || state.sendingDraft || state.returningAfterSend) return;
      saveDraft({ silent: true }).catch(function () {});
    }, delay || 600);
  }

  function flushSave() {
    if (!state.root || !state.initialised || state.sendingDraft || state.returningAfterSend) return;
    saveDraft({ silent: true }).catch(function () {});
  }

  function scheduleSync(delay) {
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(syncEnhancements, delay || 250);
  }

  function syncEnhancements() {
    if (!state.root) return;
    var language = activeLanguage(state.root);
    if (language !== state.lastLang) {
      state.lastLang = language;
      state.scanDirty = true;
      updateDirection(state.root, language);
    }
    if (state.scanDirty || !state.lastScan || Date.now() - state.lastScan > 10000) {
      var scan = scanForm();
      if (scan.root) state.root = scan.root;
      applyCameraOnly(scan);
      state.scanDirty = false;
      state.lastScan = Date.now();
    } else {
      applyCameraOnly({ questions: [] });
    }
    applyDirAuto(document);
    syncNativeSendButtons();
  }

  function onActivity(event) {
    if (event && event.target && event.target.closest && event.target.closest('#mandi-form-actions')) return;
    scheduleSave(500);
    scheduleSync(250);
  }

  function tick() {
    if (!state.root) {
      if (!state.initialised) {
        var scan = scanForm();
        if (scan.root && document.querySelector('#forms-app .odk-form')) onRootReady(scan);
      }
      return;
    }
    try {
      var xml = currentXml();
      if (xml && xml !== state.lastObservedXml) {
        state.lastObservedXml = xml;
        scheduleSave(650);
      }
    } catch (error) {
      // Ignore transient read failures while the form updates.
    }
    if (state.draftRecord && state.draftRecord.status === 'ready' &&
        !state.saving && !state.sendingDraft) {
      syncDraftFromStore();
    }
    syncEnhancements();
  }

  async function onRootReady(scan) {
    if (state.initialised) return;
    state.initialised = true;
    state.root = scan.root;
    readPortalContext();
    injectToolbar();
    applyCameraOnly(scan);
    state.lastLang = activeLanguage(state.root);
    updateDirection(state.root, state.lastLang);
    applyDirAuto(document);
    syncNativeSendButtons();
    renderStatus();
    try { await loadFormInfo(); } catch (error) { /* keep going */ }
    try { await maybeRestoreDraft(); } catch (error) { showToast(t('saveFailed')); }
    subscribeDraftUpdates();
    state.baselineXml = currentXml();
    state.lastObservedXml = state.baselineXml;
    if (state.draftRecord) applyDraftRecordStatus(state.draftRecord);
    else setStatus('draft', t('autoSaved'));
    updateToolbarText();
    renderStatus();
    if (state.draftRecord && state.draftRecord.status === 'ready') {
      try { global.MandiDrafts.registerBackgroundSend(); } catch (error) { /* optional */ }
    }
    document.addEventListener('input', onActivity, true);
    document.addEventListener('change', onActivity, true);
    document.addEventListener('click', onActivity, true);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flushSave();
      else syncEnhancements();
    });
    global.addEventListener('pagehide', flushSave);
    global.addEventListener('online', function () {
      scheduleSync(100);
      flushSave();
      if (state.draftRecord && state.draftRecord.status === 'ready') {
        try { global.MandiDrafts.registerBackgroundSend(); } catch (error) { /* optional */ }
      }
    });
    var container = document.getElementById('forms-app') || document.body;
    try {
      state.observer = new MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i += 1) {
          if (mutations[i].type === 'childList' && mutations[i].addedNodes &&
              mutations[i].addedNodes.length) {
            state.scanDirty = true;
            break;
          }
        }
        if (mutations.length) scheduleSync(220);
      });
      state.observer.observe(container, { childList: true, subtree: true });
    } catch (error) {
      state.observer = null;
    }
    setInterval(tick, 1200);
  }

  state.locale = defaultLocale();
  (function waitForForm() {
    if (!global.MandiDrafts) {
      setTimeout(waitForForm, 250);
      return;
    }
    if (!document.body) {
      setTimeout(waitForForm, 100);
      return;
    }
    var scan = scanForm();
    if (scan.root && document.querySelector('#forms-app .odk-form')) {
      onRootReady(scan);
      return;
    }
    setTimeout(waitForForm, 250);
  })();
})(window);
