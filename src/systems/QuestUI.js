import * as THREE from 'three';
import { QUEST_LABELS } from '../data/quests.js';

// Messenger-style overlay: checklist panel (opened from top-right menu) +
// side-button strip (music / appearance / emote) matching messenger's look.
export class QuestUI {
  constructor(scene, camera, renderer) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.quests = new Map();
    this.panelOpen = false;
    this.onItemReceived = null;
    this.onQuestCompleted = null;
    this.onPrestigeUnlocked = null;
    this._prestigeAvailable = false; // () => void, fired when 5+ street quests complete
    this._prestigeConfirmOpen = false;

    this._buildSidebar();
    this._buildChecklistPanel();
    this.hidePanel();
  }

  _buildSidebar() {
    const strip = document.createElement('div');
    strip.id = 'messenger-sidebar';
    Object.assign(strip.style, {
      position: 'fixed', top: '16px', right: '16px', zIndex: '260',
      pointerEvents: 'none',
    });

    const buttons = [
      { id: 'sidebar-menu', label: '☰', title: 'Checklist', onClick: () => this.togglePanel() },
      { id: 'sidebar-music', label: '♪', title: 'Music' },
      { id: 'sidebar-appearance', label: '👕', title: 'Appearance' },
      { id: 'sidebar-emote', label: '💩', title: 'Emote' },
    ];

    buttons.forEach((b) => {
      const btn = document.createElement('button');
      btn.id = b.id;
      btn.textContent = b.label;
      btn.title = b.title;
      btn.setAttribute('tabindex', '0');
      btn.setAttribute('aria-label', b.title);
      Object.assign(btn.style, {
        position: 'relative',
        width: '52px', height: '52px',
        marginBottom: '10px',
        background: '#e8e8e8', border: '3px solid #333', borderRadius: '8px',
        fontSize: '22px', fontWeight: '700', color: '#1a1a1a',
        cursor: 'pointer', boxShadow: '0 4px 0 rgba(0,0,0,0.25)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        pointerEvents: 'auto',
        userSelect: 'none',
      });
      btn.addEventListener('click', (e) => { e.stopPropagation(); b.onClick && b.onClick(); });
      strip.appendChild(btn);
    });

    document.body.appendChild(strip);
    this.sidebar = strip;
    this.menuBtn = strip.querySelector('#sidebar-menu');
  }

  _buildChecklistPanel() {
    const panel = document.createElement('div');
    panel.id = 'checklist-panel';
    Object.assign(panel.style, {
      position: 'fixed', top: '40px', right: '16px', width: '340px',
      background: '#fff', border: '3px solid #333', borderRadius: '10px',
      boxShadow: '0 8px 0 rgba(0,0,0,0.25)', zIndex: '270',
      fontFamily: "'Courier New', Courier, monospace",
      pointerEvents: 'auto',
      display: 'none',
    });

    const header = document.createElement('div');
    header.textContent = 'CHECKLIST:';
    Object.assign(header.style, {
      padding: '16px 16px 8px', fontSize: '15px', fontWeight: '700',
      color: '#1a1a1a', borderBottom: '1px solid #ccc',
    });

    // Prestige activate button — shown when endgame is unlocked.
    const prestigeBtn = document.createElement('button');
    prestigeBtn.id = 'checklist-prestige';
    prestigeBtn.type = 'button';
    prestigeBtn.textContent = '★ PRESTIGE ★';
    Object.assign(prestigeBtn.style, {
      float: 'right', margin: '0 16px 8px',
      padding: '6px 12px', fontSize: '12px', fontWeight: '700',
      color: '#fff', background: '#44aaff', border: '3px solid #333',
      borderRadius: '6px', cursor: 'pointer', boxShadow: '0 3px 0 rgba(0,0,0,0.25)',
      fontFamily: "'Courier New', Courier, monospace",
      display: 'none',
    });
    prestigeBtn.setAttribute('aria-label', 'Prestige: reset quests for a lasting multiplier');
    prestigeBtn.setAttribute('aria-controls', 'checklist-prestige-confirm');
    prestigeBtn.setAttribute('aria-expanded', 'false');
    prestigeBtn.addEventListener('click', () => {
      this._requestPrestigeConfirmation();
    });
    header.appendChild(prestigeBtn);

    // Inline confirmation bar — avoids accidental one-click progress reset
    // and replaces blocking window.confirm() with a panel-matched prompt.
    const prestigeConfirm = document.createElement('div');
    prestigeConfirm.id = 'checklist-prestige-confirm';
    prestigeConfirm.setAttribute('role', 'alertdialog');
    prestigeConfirm.setAttribute('aria-label', 'Confirm prestige reset');
    Object.assign(prestigeConfirm.style, {
      margin: '10px 16px 0',
      padding: '10px',
      background: '#fff3f0',
      border: '2px solid #333',
      borderRadius: '6px',
      boxShadow: '0 3px 0 rgba(0,0,0,0.2)',
      fontSize: '12px',
      color: '#1a1a1a',
      display: 'none',
    });
    prestigeConfirm.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this._cancelPrestigeConfirmation();
      }
    });

    const prestigeConfirmMsg = document.createElement('div');
    prestigeConfirmMsg.textContent = 'Reset ALL quest progress? This cannot be undone.';
    Object.assign(prestigeConfirmMsg.style, {
      fontWeight: '700',
      marginBottom: '8px',
      lineHeight: '1.4',
    });

    const prestigeConfirmActions = document.createElement('div');
    Object.assign(prestigeConfirmActions.style, {
      display: 'flex',
      gap: '8px',
      justifyContent: 'flex-end',
    });

    const prestigeConfirmCancelBtn = document.createElement('button');
    prestigeConfirmCancelBtn.id = 'checklist-prestige-cancel';
    prestigeConfirmCancelBtn.type = 'button';
    prestigeConfirmCancelBtn.textContent = 'Cancel';
    prestigeConfirmCancelBtn.setAttribute('aria-label', 'Cancel prestige reset');
    Object.assign(prestigeConfirmCancelBtn.style, {
      padding: '5px 10px',
      fontSize: '12px',
      fontWeight: '700',
      color: '#1a1a1a',
      background: '#e8e8e8',
      border: '2px solid #333',
      borderRadius: '5px',
      cursor: 'pointer',
      fontFamily: "'Courier New', Courier, monospace",
    });
    prestigeConfirmCancelBtn.addEventListener('click', () => {
      this._cancelPrestigeConfirmation();
    });

    const prestigeConfirmYesBtn = document.createElement('button');
    prestigeConfirmYesBtn.id = 'checklist-prestige-confirm-yes';
    prestigeConfirmYesBtn.type = 'button';
    prestigeConfirmYesBtn.textContent = 'Confirm Reset';
    prestigeConfirmYesBtn.setAttribute('aria-label', 'Confirm resetting all quest progress');
    Object.assign(prestigeConfirmYesBtn.style, {
      padding: '5px 10px',
      fontSize: '12px',
      fontWeight: '700',
      color: '#fff',
      background: '#c25959',
      border: '2px solid #333',
      borderRadius: '5px',
      cursor: 'pointer',
      fontFamily: "'Courier New', Courier, monospace",
    });
    prestigeConfirmYesBtn.addEventListener('click', () => {
      this._confirmPrestige();
    });

    prestigeConfirmActions.appendChild(prestigeConfirmCancelBtn);
    prestigeConfirmActions.appendChild(prestigeConfirmYesBtn);
    prestigeConfirm.appendChild(prestigeConfirmMsg);
    prestigeConfirm.appendChild(prestigeConfirmActions);

    const list = document.createElement('div');
    list.id = 'checklist-list';
    Object.assign(list.style, { padding: '10px 16px 16px', fontSize: '14px', lineHeight: '1.9' });

    const close = document.createElement('button');
    close.textContent = '×';
    Object.assign(close.style, {
      position: 'absolute', top: '10px', right: '12px',
      width: '28px', height: '28px', background: 'transparent', border: 'none',
      fontSize: '20px', cursor: 'pointer',
    });
    close.addEventListener('click', () => this.hidePanel());
    close.setAttribute('tabindex', '0');
    close.setAttribute('aria-label', 'Close checklist');
    close.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.hidePanel();
      }
    });

    panel.appendChild(header);
    panel.appendChild(prestigeConfirm);
    panel.appendChild(list);
    panel.appendChild(close);
    document.body.appendChild(panel);

    this.panel = panel;
    this.list = list;
    this.prestigeBtn = panel.querySelector('#checklist-prestige');
    this.prestigeConfirm = prestigeConfirm;
    this.prestigeConfirmYesBtn = prestigeConfirmYesBtn;
    this.prestigeConfirmCancelBtn = prestigeConfirmCancelBtn;
  }

  setQuests(quests) {
    this.quests = quests;
    this._renderList();
  }

  _requestPrestigeConfirmation() {
    if (!this._prestigeAvailable) return;
    this._prestigeConfirmOpen = true;
    if (this.prestigeConfirm) this.prestigeConfirm.style.display = '';
    if (this.prestigeBtn) this.prestigeBtn.setAttribute('aria-expanded', 'true');
    // Default focus to Cancel so pressing Enter accidentally does not wipe progress.
    if (this.prestigeConfirmCancelBtn) this.prestigeConfirmCancelBtn.focus();
  }

  _cancelPrestigeConfirmation() {
    this._prestigeConfirmOpen = false;
    if (this.prestigeConfirm) this.prestigeConfirm.style.display = 'none';
    if (this.prestigeBtn) this.prestigeBtn.setAttribute('aria-expanded', 'false');
  }

  _confirmPrestige() {
    if (!this._prestigeConfirmOpen || !this._prestigeAvailable) {
      this._cancelPrestigeConfirmation();
      return;
    }
    this._cancelPrestigeConfirmation();
    if (this.onPrestigeActivate) this.onPrestigeActivate();
  }

  _renderList() {
    this.list.innerHTML = '';
    // Prestige button visible when endgame is unlocked.
    if (this.prestigeBtn) {
      this.prestigeBtn.style.display = this._prestigeAvailable ? '' : 'none';
    }
    if (!this._prestigeAvailable && this._prestigeConfirmOpen) {
      this._cancelPrestigeConfirmation();
    }
    // Endgame indicator: prestige available banner at top of checklist.
    if (this._prestigeAvailable) {
      const banner = document.createElement('div');
      Object.assign(banner.style, {
        padding: '10px 16px', marginBottom: '10px',
        background: '#44aaff', color: '#fff', fontWeight: '700', fontSize: '13px',
        borderRadius: '6px', textAlign: 'center',
      });
      banner.textContent = '★ PRESTIGE AVAILABLE ★ — Speak to the Planet Guardian';
      this.list.appendChild(banner);
    }
    for (const [id, q] of this.quests) {
      const done = q.steps.filter((s) => s.completed).length;
      const row = document.createElement('div');
      Object.assign(row.style, {
        marginBottom: '10px', paddingBottom: '8px',
        borderBottom: q.completed ? 'none' : '1px solid #eee',
      });

      const label = QUEST_LABELS[id] || q.description;
      const title = document.createElement('div');
      Object.assign(title.style, {
        color: q.completed ? '#999' : q.color || '#1a1a1a',
        fontWeight: '700', fontSize: '14px', marginBottom: '4px',
      });
      title.textContent = label;

      const progress = document.createElement('div');
      Object.assign(progress.style, {
        color: q.completed ? '#666' : '#333', fontSize: '13px',
      });
      progress.textContent = q.completed ? 'COMPLETED' : `${done} / ${q.steps.length}`;

      row.appendChild(title);
      row.appendChild(progress);
      this.list.appendChild(row);
    }
  }

  showPanel() {
    this.panelOpen = true;
    this.panel.style.display = '';
    this._renderList();
  }

  hidePanel() {
    this.panelOpen = false;
    this._cancelPrestigeConfirmation();
    this.panel.style.display = 'none';
  }

  togglePanel() {
    if (this.panelOpen) this.hidePanel(); else this.showPanel();
  }

  setQuestCompleted(questId, reward) {
    const q = this.quests.get(questId);
    if (!q) return;
    q.completed = true;
    const completionText = QUEST_COMPLETION_TEXT[questId] || 'Quest completed!';
    this.uiAddRewardNotification(completionText, reward);
    this._renderList();
  }

  uiAddRewardNotification(text, reward) {
    const el = document.createElement('div');
    el.setAttribute('role', 'alert');
    el.setAttribute('aria-live', 'polite');
    Object.assign(el.style, {
      position: 'fixed', top: '70px', right: '16px', width: '260px',
      background: '#fff', border: '3px solid #333', borderRadius: '8px',
      boxShadow: '0 6px 0 rgba(0,0,0,0.25)', padding: '12px', zIndex: '280',
      fontFamily: "'Courier New', Courier, monospace",
    });
    const title = document.createElement('div');
    title.textContent = 'QUEST COMPLETED';
    Object.assign(title.style, { fontWeight: '700', color: '#1a1a1a', marginBottom: '6px' });
    const body = document.createElement('div');
    body.textContent = text;
    Object.assign(body.style, { color: '#333', marginBottom: '6px', fontSize: '13px' });
    const rewards = document.createElement('div');
    rewards.textContent = `+${reward.xp} XP  +${reward.coins} coins  +${reward.reputation} rep`;
    Object.assign(rewards.style, { color: '#d9936a', fontWeight: '700', fontSize: '12px' });
    el.appendChild(title);
    el.appendChild(body);
    el.appendChild(rewards);
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }

  dispose() {
    if (this.sidebar?.parentNode) this.sidebar.parentNode.removeChild(this.sidebar);
    if (this.panel?.parentNode) this.panel.parentNode.removeChild(this.panel);
  }
}
