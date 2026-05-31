const wall = document.getElementById('wall');
const colorPicker = document.getElementById('color-picker');
const colorOptions = document.querySelectorAll('.color-option');
const tagFilter = document.getElementById('tag-filter');
const templateBtn = document.getElementById('template-btn');
const drawingBtn = document.getElementById('drawing-btn');
const zoneBtn = document.getElementById('zone-btn');
const templateModal = document.getElementById('template-modal');
const zoneModal = document.getElementById('zone-modal');
const passwordModal = document.getElementById('password-modal');
const drawingModal = document.getElementById('drawing-modal');
const currentZoneName = document.getElementById('current-zone-name');
const exitZoneBtn = document.getElementById('exit-zone-btn');

const stickers = {};
let ws = null;
let activeStickerId = null;
let colorPickerTargetStickerId = null;
const likedStickers = new Set();
const pendingUpdates = new Set();
const clientId = 'client_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
const draggingStickers = new Set();

let currentTagFilter = 'all';
let currentPrivateZone = null;
let pendingTemplateSticker = null;
let pendingDrawingStickerId = null;

let drawingCanvas, drawingCtx;
let isDrawing = false;
let drawingLastX, drawingLastY;

function generateId() {
  return 'sticker_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

function generateReplyId() {
  return 'reply_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

function generateZoneId() {
  return 'zone_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

const defaultColors = ['#FFEB3B', '#FF9800', '#F44336', '#E91E63', '#9C27B0', '#673AB7', '#3F51B5', '#2196F3', '#03A9F4', '#00BCD4', '#009688', '#4CAF50', '#8BC34A', '#CDDC39', '#FFC107', '#795548'];

function getRandomColor() {
  return defaultColors[Math.floor(Math.random() * defaultColors.length)];
}

function initWebSocket() {
  ws = new WebSocket('ws://' + window.location.host);
  
  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    handleServerUpdate(data);
  };
  
  ws.onclose = () => {
    setTimeout(initWebSocket, 2000);
  };
}

function handleServerUpdate(data) {
  if (data.type === 'create' || data.type === 'update') {
    if (draggingStickers.has(data.sticker.id)) {
      return;
    }
    
    if (currentPrivateZone && data.sticker.privateZone !== currentPrivateZone) {
      return;
    }
    
    if (!currentPrivateZone && data.sticker.privateZone) {
      return;
    }
    
    if (currentTagFilter !== 'all' && (!data.sticker.tags || !data.sticker.tags.includes(currentTagFilter))) {
      if (stickers[data.sticker.id]) {
        removeSticker(data.sticker.id);
      }
      return;
    }
    
    if (!stickers[data.sticker.id]) {
      renderSticker(data.sticker);
    } else {
      if (data.sticker.version && stickers[data.sticker.id].version && 
          data.sticker.version < stickers[data.sticker.id].version) {
        return;
      }
      updateStickerFromRemote(data.sticker);
    }
    stickers[data.sticker.id] = data.sticker;
  } else if (data.type === 'delete') {
    removeSticker(data.id);
    delete stickers[data.id];
  } else if (data.type === 'like') {
    if (stickers[data.id]) {
      stickers[data.id].likes = data.likes;
      if (data.version) {
        stickers[data.id].version = data.version;
      }
      updateLikeDisplay(data.id, data.likes);
    }
  } else if (data.type === 'reply') {
    if (stickers[data.stickerId]) {
      if (!stickers[data.stickerId].replies) {
        stickers[data.stickerId].replies = [];
      }
      const exists = stickers[data.stickerId].replies.some(r => r.id === data.reply.id);
      if (!exists) {
        stickers[data.stickerId].replies.push(data.reply);
        addReplyToUI(data.stickerId, data.reply);
      }
    }
  }
}

function sendToServer(data) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

async function saveStickerToServer(sticker) {
  try {
    const response = await fetch('/api/stickers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...sticker,
        version: sticker.version || 0,
        clientId
      })
    });
    const result = await response.json();
    
    if (result.conflict) {
      if (!draggingStickers.has(sticker.id)) {
        stickers[sticker.id] = result.currentSticker;
        updateStickerFromRemote(result.currentSticker);
      }
    } else if (result.success && result.sticker) {
      stickers[sticker.id].version = result.sticker.version;
    }
  } catch (e) {
    console.error('Save failed:', e);
  }
}

async function loadStickers() {
  try {
    const url = new URL('/api/stickers', window.location.origin);
    if (currentTagFilter !== 'all') {
      url.searchParams.set('tag', currentTagFilter);
    }
    if (currentPrivateZone) {
      url.searchParams.set('zone', currentPrivateZone);
    }
    
    const response = await fetch(url);
    const data = await response.json();
    
    Object.keys(stickers).forEach(id => {
      if (!data[id]) {
        removeSticker(id);
        delete stickers[id];
      }
    });
    
    Object.values(data).forEach(sticker => {
      stickers[sticker.id] = sticker;
      if (!document.getElementById('sticker-' + sticker.id)) {
        renderSticker(sticker);
      } else {
        updateStickerFromRemote(sticker);
      }
    });
    
    await updateTagFilter();
  } catch (e) {
    console.error('Load failed:', e);
  }
}

async function updateTagFilter() {
  try {
    const response = await fetch('/api/stickers/tags');
    const data = await response.json();
    
    const currentValue = tagFilter.value;
    tagFilter.innerHTML = '<option value="all">全部</option>';
    
    data.tags.forEach(tag => {
      const option = document.createElement('option');
      option.value = tag;
      option.textContent = tag;
      tagFilter.appendChild(option);
    });
    
    tagFilter.value = currentValue;
  } catch (e) {
    console.error('Load tags failed:', e);
  }
}

function createSticker(x, y, template = null) {
  const id = generateId();
  const sticker = {
    id,
    x,
    y,
    width: 250,
    height: 250,
    content: template ? template.defaultContent : '',
    color: template ? template.defaultColor : getRandomColor(),
    likes: 0,
    replies: [],
    tags: template ? [...template.tags] : [],
    privateZone: currentPrivateZone,
    templateId: template ? template.id : null,
    drawingData: null,
    created_at: Date.now(),
    updated_at: Date.now(),
    version: 1
  };
  
  stickers[id] = sticker;
  renderSticker(sticker);
  saveStickerToServer(sticker);
  sendToServer({ type: 'create', sticker });
  setActiveSticker(id);
  updateTagFilter();
}

function renderSticker(sticker) {
  const div = document.createElement('div');
  div.className = 'sticker';
  div.id = 'sticker-' + sticker.id;
  div.style.left = sticker.x + 'px';
  div.style.top = sticker.y + 'px';
  div.style.width = sticker.width + 'px';
  div.style.height = sticker.height + 'px';
  div.style.background = sticker.color;
  div.dataset.id = sticker.id;
  
  let drawingHtml = '';
  if (sticker.drawingData) {
    drawingHtml = `<img class="sticker-drawing" src="${sticker.drawingData}" alt="涂鸦">`;
  }
  
  const tagsHtml = (sticker.tags || []).map(tag => 
    `<span class="tag">${escapeHtml(tag)}<span class="tag-remove" data-tag="${escapeHtml(tag)}">×</span></span>`
  ).join('');
  
  div.innerHTML = `
    <div class="sticker-header">
      <button class="sticker-btn tag-btn" title="添加标签">🏷️</button>
      <button class="sticker-btn drawing-btn" title="手绘涂鸦">🖌️</button>
      <button class="sticker-btn color-btn" title="更换颜色">🎨</button>
      <button class="sticker-btn delete-btn" title="删除">✕</button>
    </div>
    <div class="sticker-tags">
      ${tagsHtml}
      <input type="text" class="tag-input" placeholder="+标签">
    </div>
    ${drawingHtml}
    <textarea class="sticker-content" placeholder="写下你的心愿...">${escapeHtml(sticker.content)}</textarea>
    <div class="sticker-footer">
      <button class="like-btn" data-liked="false">
        <span class="like-icon">❤️</span>
        <span class="like-count">${sticker.likes}</span>
      </button>
      <button class="reply-btn">💬 回复 (${sticker.replies ? sticker.replies.length : 0})</button>
    </div>
    <div class="replies-container hidden"></div>
    <div class="reply-input-container hidden">
      <input type="text" class="reply-input" placeholder="输入回复...">
      <button class="reply-submit">发送</button>
    </div>
  `;
  
  wall.appendChild(div);
  setupStickerEvents(div, sticker.id);
  
  if (sticker.replies && sticker.replies.length > 0) {
    const repliesContainer = div.querySelector('.replies-container');
    repliesContainer.classList.remove('hidden');
    sticker.replies.forEach(reply => {
      addReplyToUI(sticker.id, reply, false);
    });
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function setupStickerEvents(element, id) {
  const content = element.querySelector('.sticker-content');
  const deleteBtn = element.querySelector('.delete-btn');
  const colorBtn = element.querySelector('.color-btn');
  const tagBtn = element.querySelector('.tag-btn');
  const drawingBtn = element.querySelector('.drawing-btn');
  const likeBtn = element.querySelector('.like-btn');
  const replyBtn = element.querySelector('.reply-btn');
  const repliesContainer = element.querySelector('.replies-container');
  const replyInputContainer = element.querySelector('.reply-input-container');
  const replyInput = element.querySelector('.reply-input');
  const replySubmit = element.querySelector('.reply-submit');
  const tagInput = element.querySelector('.tag-input');
  const tagsContainer = element.querySelector('.sticker-tags');
  const drawingImg = element.querySelector('.sticker-drawing');
  
  let isDragging = false;
  let startX, startY, initialX, initialY;
  
  element.addEventListener('mousedown', (e) => {
    if (e.target === content || e.target === deleteBtn || e.target === colorBtn || 
        e.target === tagBtn || e.target === drawingBtn ||
        e.target === likeBtn || e.target === replyBtn || 
        e.target === replyInput || e.target === replySubmit ||
        e.target === tagInput || e.target.classList.contains('tag-remove') ||
        e.target === drawingImg) {
      return;
    }
    
    isDragging = true;
    draggingStickers.add(id);
    startX = e.clientX;
    startY = e.clientY;
    initialX = stickers[id].x;
    initialY = stickers[id].y;
    setActiveSticker(id);
    
    e.preventDefault();
  });
  
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    
    const newX = Math.max(0, initialX + dx);
    const newY = Math.max(0, initialY + dy);
    
    element.style.left = newX + 'px';
    element.style.top = newY + 'px';
    
    stickers[id].x = newX;
    stickers[id].y = newY;
    
    scheduleUpdate(id);
  });
  
  document.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
      draggingStickers.delete(id);
      flushUpdate(id);
    }
  });
  
  content.addEventListener('input', () => {
    stickers[id].content = content.value;
    scheduleUpdate(id);
  });
  
  content.addEventListener('blur', () => {
    flushUpdate(id);
  });
  
  deleteBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (confirm('确定要删除这个心愿便利贴吗？')) {
      try {
        await fetch('/api/stickers/' + id, { method: 'DELETE' });
        sendToServer({ type: 'delete', id });
        removeSticker(id);
        delete stickers[id];
        updateTagFilter();
      } catch (e) {
        console.error('Delete failed:', e);
      }
    }
  });
  
  colorBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    colorPickerTargetStickerId = id;
    showColorPicker(e.clientX, e.clientY);
  });
  
  tagBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    tagInput.focus();
  });
  
  drawingBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openDrawingModal(id);
  });
  
  tagInput.addEventListener('keypress', async (e) => {
    if (e.key === 'Enter') {
      const tag = tagInput.value.trim();
      if (tag && !stickers[id].tags.includes(tag)) {
        stickers[id].tags.push(tag);
        
        const tagSpan = document.createElement('span');
        tagSpan.className = 'tag';
        tagSpan.innerHTML = `${escapeHtml(tag)}<span class="tag-remove" data-tag="${escapeHtml(tag)}">×</span>`;
        tagsContainer.insertBefore(tagSpan, tagInput);
        
        scheduleUpdate(id);
        flushUpdate(id);
        updateTagFilter();
      }
      tagInput.value = '';
    }
  });
  
  tagsContainer.addEventListener('click', async (e) => {
    if (e.target.classList.contains('tag-remove')) {
      const tag = e.target.dataset.tag;
      stickers[id].tags = stickers[id].tags.filter(t => t !== tag);
      e.target.parentElement.remove();
      scheduleUpdate(id);
      flushUpdate(id);
      updateTagFilter();
    }
  });
  
  likeBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (likedStickers.has(id)) return;
    
    try {
      const response = await fetch('/api/stickers/' + id + '/like', { method: 'POST' });
      const result = await response.json();
      if (result.success) {
        likedStickers.add(id);
        stickers[id].likes = result.likes;
        stickers[id].version = result.version;
        updateLikeDisplay(id, stickers[id].likes);
        sendToServer({ type: 'like', id, likes: stickers[id].likes, version: result.version });
      }
    } catch (e) {
      console.error('Like failed:', e);
    }
  });
  
  replyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    repliesContainer.classList.toggle('hidden');
    replyInputContainer.classList.toggle('hidden');
    replyInput.focus();
  });
  
  replySubmit.addEventListener('click', async (e) => {
    e.stopPropagation();
    const replyText = replyInput.value.trim();
    if (!replyText) return;
    
    const reply = {
      id: generateReplyId(),
      content: replyText,
      created_at: Date.now()
    };
    
    try {
      const response = await fetch('/api/stickers/' + id + '/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reply)
      });
      const result = await response.json();
      
      if (result.success) {
        if (!stickers[id].replies) {
          stickers[id].replies = [];
        }
        stickers[id].replies.push(reply);
        if (result.version) {
          stickers[id].version = result.version;
        }
        addReplyToUI(id, reply);
        replyInput.value = '';
        sendToServer({ type: 'reply', stickerId: id, reply, version: result.version });
      }
    } catch (e) {
      console.error('Reply failed:', e);
    }
  });
  
  replyInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      replySubmit.click();
    }
  });
}

function openDrawingModal(stickerId) {
  pendingDrawingStickerId = stickerId;
  drawingModal.classList.remove('hidden');
  
  setTimeout(() => {
    const canvas = document.getElementById('drawing-canvas');
    const container = canvas.parentElement;
    canvas.width = container.clientWidth - 40;
    canvas.height = 250;
    
    drawingCanvas = canvas;
    drawingCtx = canvas.getContext('2d');
    drawingCtx.fillStyle = '#ffffff';
    drawingCtx.fillRect(0, 0, canvas.width, canvas.height);
    
    const sticker = stickers[stickerId];
    if (sticker && sticker.drawingData) {
      const img = new Image();
      img.onload = () => {
        drawingCtx.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.src = sticker.drawingData;
    }
    
    setupDrawingEvents();
  }, 100);
}

function setupDrawingEvents() {
  const colorInput = document.getElementById('drawing-color');
  const sizeInput = document.getElementById('drawing-size');
  const clearBtn = document.getElementById('drawing-clear');
  const saveBtn = document.getElementById('drawing-save');
  
  drawingCtx.strokeStyle = colorInput.value;
  drawingCtx.lineWidth = parseInt(sizeInput.value);
  drawingCtx.lineCap = 'round';
  drawingCtx.lineJoin = 'round';
  
  colorInput.addEventListener('input', () => {
    drawingCtx.strokeStyle = colorInput.value;
  });
  
  sizeInput.addEventListener('input', () => {
    drawingCtx.lineWidth = parseInt(sizeInput.value);
  });
  
  clearBtn.addEventListener('click', () => {
    drawingCtx.fillStyle = '#ffffff';
    drawingCtx.fillRect(0, 0, drawingCanvas.width, drawingCanvas.height);
  });
  
  saveBtn.addEventListener('click', () => {
    const dataUrl = drawingCanvas.toDataURL('image/png');
    const stickerId = pendingDrawingStickerId;
    
    if (stickerId && stickers[stickerId]) {
      stickers[stickerId].drawingData = dataUrl;
      
      let drawingImg = document.querySelector(`#sticker-${stickerId} .sticker-drawing`);
      if (!drawingImg) {
        const tagsEl = document.querySelector(`#sticker-${stickerId} .sticker-tags`);
        drawingImg = document.createElement('img');
        drawingImg.className = 'sticker-drawing';
        tagsEl.after(drawingImg);
      }
      drawingImg.src = dataUrl;
      
      scheduleUpdate(stickerId);
      flushUpdate(stickerId);
      sendToServer({ type: 'update', sticker: stickers[stickerId] });
    }
    
    drawingModal.classList.add('hidden');
    pendingDrawingStickerId = null;
  });
  
  function getPos(e) {
    const rect = drawingCanvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  }
  
  drawingCanvas.addEventListener('mousedown', (e) => {
    isDrawing = true;
    const pos = getPos(e);
    drawingLastX = pos.x;
    drawingLastY = pos.y;
  });
  
  drawingCanvas.addEventListener('mousemove', (e) => {
    if (!isDrawing) return;
    const pos = getPos(e);
    drawingCtx.beginPath();
    drawingCtx.moveTo(drawingLastX, drawingLastY);
    drawingCtx.lineTo(pos.x, pos.y);
    drawingCtx.stroke();
    drawingLastX = pos.x;
    drawingLastY = pos.y;
  });
  
  drawingCanvas.addEventListener('mouseup', () => {
    isDrawing = false;
  });
  
  drawingCanvas.addEventListener('mouseleave', () => {
    isDrawing = false;
  });
}

function scheduleUpdate(id) {
  pendingUpdates.add(id);
}

function flushUpdate(id) {
  if (pendingUpdates.has(id)) {
    pendingUpdates.delete(id);
    const sticker = stickers[id];
    if (sticker) {
      saveStickerToServer(sticker);
      sendToServer({ type: 'update', sticker });
    }
  }
}

setInterval(() => {
  pendingUpdates.forEach(id => flushUpdate(id));
}, 5000);

function updateStickerFromRemote(sticker) {
  const element = document.getElementById('sticker-' + sticker.id);
  if (!element) return;
  
  element.style.left = sticker.x + 'px';
  element.style.top = sticker.y + 'px';
  element.style.background = sticker.color;
  
  const content = element.querySelector('.sticker-content');
  if (content !== document.activeElement) {
    content.value = sticker.content;
  }
  
  updateLikeDisplay(sticker.id, sticker.likes);
  
  const drawingImg = element.querySelector('.sticker-drawing');
  if (sticker.drawingData) {
    if (!drawingImg) {
      const tagsEl = element.querySelector('.sticker-tags');
      const newImg = document.createElement('img');
      newImg.className = 'sticker-drawing';
      newImg.src = sticker.drawingData;
      tagsEl.after(newImg);
    } else if (drawingImg.src !== sticker.drawingData) {
      drawingImg.src = sticker.drawingData;
    }
  }
}

function updateLikeDisplay(id, likes) {
  const element = document.getElementById('sticker-' + id);
  if (!element) return;
  
  const likeCount = element.querySelector('.like-count');
  likeCount.textContent = likes;
  
  const likeBtn = element.querySelector('.like-btn');
  if (likedStickers.has(id)) {
    likeBtn.classList.add('liked');
  }
}

function addReplyToUI(stickerId, reply, updateCount = true) {
  const element = document.getElementById('sticker-' + stickerId);
  if (!element) return;
  
  const existingReply = element.querySelector(`[data-reply-id="${reply.id}"]`);
  if (existingReply) return;
  
  const repliesContainer = element.querySelector('.replies-container');
  repliesContainer.classList.remove('hidden');
  
  const replyDiv = document.createElement('div');
  replyDiv.className = 'reply-item';
  replyDiv.dataset.replyId = reply.id;
  replyDiv.textContent = reply.content;
  repliesContainer.appendChild(replyDiv);
  repliesContainer.scrollTop = repliesContainer.scrollHeight;
  
  if (updateCount) {
    const replyBtn = element.querySelector('.reply-btn');
    const count = repliesContainer.querySelectorAll('.reply-item').length;
    replyBtn.textContent = '💬 回复 (' + count + ')';
  }
}

function removeSticker(id) {
  const element = document.getElementById('sticker-' + id);
  if (element) {
    element.remove();
  }
  draggingStickers.delete(id);
}

function setActiveSticker(id) {
  if (activeStickerId) {
    const prev = document.getElementById('sticker-' + activeStickerId);
    if (prev) prev.classList.remove('active');
  }
  
  activeStickerId = id;
  const element = document.getElementById('sticker-' + id);
  if (element) {
    element.classList.add('active');
  }
}

function showColorPicker(x, y) {
  colorPicker.style.left = x + 'px';
  colorPicker.style.top = y + 'px';
  colorPicker.classList.remove('hidden');
}

function hideColorPicker() {
  colorPicker.classList.add('hidden');
  colorPickerTargetStickerId = null;
}

colorOptions.forEach(option => {
  option.addEventListener('click', async () => {
    const color = option.dataset.color;
    if (colorPickerTargetStickerId) {
      const id = colorPickerTargetStickerId;
      stickers[id].color = color;
      
      const element = document.getElementById('sticker-' + id);
      if (element) {
        element.style.background = color;
      }
      
      saveStickerToServer(stickers[id]);
      sendToServer({ type: 'update', sticker: stickers[id] });
    }
    hideColorPicker();
  });
});

wall.addEventListener('dblclick', (e) => {
  if (e.target === wall) {
    createSticker(e.clientX - 100, e.clientY - 100);
  }
});

document.addEventListener('click', (e) => {
  if (!colorPicker.contains(e.target) && !e.target.classList.contains('color-btn')) {
    hideColorPicker();
  }
  
  if (e.target === wall) {
    if (activeStickerId) {
      const prev = document.getElementById('sticker-' + activeStickerId);
      if (prev) prev.classList.remove('active');
      activeStickerId = null;
    }
  }
});

tagFilter.addEventListener('change', async () => {
  currentTagFilter = tagFilter.value;
  await loadStickers();
});

templateBtn.addEventListener('click', async () => {
  pendingTemplateSticker = { x: 200, y: 150 };
  await loadTemplates();
  templateModal.classList.remove('hidden');
});

async function loadTemplates() {
  try {
    const response = await fetch('/api/templates');
    const data = await response.json();
    const templateList = document.getElementById('template-list');
    templateList.innerHTML = '';
    
    Object.values(data.templates).forEach(template => {
      const div = document.createElement('div');
      div.className = 'template-item';
      div.innerHTML = `
        <div class="template-icon">${template.icon}</div>
        <div class="template-name">${template.name}</div>
        <div class="template-tags">${(template.tags || []).join(' · ')}</div>
      `;
      div.addEventListener('click', () => {
        if (pendingTemplateSticker) {
          createSticker(pendingTemplateSticker.x, pendingTemplateSticker.y, template);
        }
        templateModal.classList.add('hidden');
        pendingTemplateSticker = null;
      });
      templateList.appendChild(div);
    });
  } catch (e) {
    console.error('Load templates failed:', e);
  }
}

zoneBtn.addEventListener('click', async () => {
  await loadZones();
  zoneModal.classList.remove('hidden');
});

async function loadZones() {
  try {
    const response = await fetch('/api/private-zones');
    const data = await response.json();
    const zoneList = document.getElementById('zone-list');
    zoneList.innerHTML = '';
    
    if (Object.keys(data.zones).length === 0) {
      zoneList.innerHTML = '<p style="color: #666; font-size: 13px;">暂无私密分区</p>';
      return;
    }
    
    Object.values(data.zones).forEach(zone => {
      const div = document.createElement('div');
      div.className = 'zone-item';
      div.innerHTML = `
        <div class="zone-info">
          <span class="zone-lock">${zone.hasPassword ? '🔒' : '🔓'}</span>
          <span>${zone.name}</span>
        </div>
        <div class="zone-actions">
          <button class="toolbar-btn" data-zone-id="${zone.id}" data-zone-name="${zone.name}" data-has-password="${zone.hasPassword}">进入</button>
        </div>
      `;
      
      const enterBtn = div.querySelector('button');
      enterBtn.addEventListener('click', () => {
        const zoneId = enterBtn.dataset.zoneId;
        const zoneName = enterBtn.dataset.zoneName;
        const hasPassword = enterBtn.dataset.hasPassword === 'true';
        
        if (hasPassword) {
          showPasswordModal(zoneId, zoneName);
        } else {
          enterZone(zoneId, zoneName);
        }
        zoneModal.classList.add('hidden');
      });
      
      zoneList.appendChild(div);
    });
  } catch (e) {
    console.error('Load zones failed:', e);
  }
}

document.getElementById('create-zone-btn').addEventListener('click', async () => {
  const name = document.getElementById('new-zone-name').value.trim();
  const password = document.getElementById('new-zone-password').value;
  
  if (!name) {
    alert('请输入分区名称');
    return;
  }
  
  const zoneId = generateZoneId();
  
  try {
    const response = await fetch('/api/private-zones', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: zoneId, name, password: password || null })
    });
    const result = await response.json();
    
    if (result.success) {
      alert('分区创建成功！');
      document.getElementById('new-zone-name').value = '';
      document.getElementById('new-zone-password').value = '';
      loadZones();
    }
  } catch (e) {
    console.error('Create zone failed:', e);
  }
});

function showPasswordModal(zoneId, zoneName) {
  document.getElementById('password-zone-name').textContent = `分区: ${zoneName}`;
  document.getElementById('zone-password-input').value = '';
  document.getElementById('password-error').classList.add('hidden');
  passwordModal.classList.remove('hidden');
  passwordModal.dataset.zoneId = zoneId;
  passwordModal.dataset.zoneName = zoneName;
}

document.getElementById('submit-zone-password').addEventListener('click', async () => {
  const password = document.getElementById('zone-password-input').value;
  const zoneId = passwordModal.dataset.zoneId;
  const zoneName = passwordModal.dataset.zoneName;
  
  try {
    const response = await fetch(`/api/private-zones/${zoneId}/access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const result = await response.json();
    
    if (result.success && result.granted) {
      passwordModal.classList.add('hidden');
      enterZone(zoneId, zoneName);
    } else {
      document.getElementById('password-error').classList.remove('hidden');
    }
  } catch (e) {
    console.error('Access zone failed:', e);
  }
});

document.getElementById('zone-password-input').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    document.getElementById('submit-zone-password').click();
  }
});

function enterZone(zoneId, zoneName) {
  currentPrivateZone = zoneId;
  currentZoneName.textContent = `🔒 ${zoneName}`;
  exitZoneBtn.classList.remove('hidden');
  
  Object.keys(stickers).forEach(id => {
    removeSticker(id);
    delete stickers[id];
  });
  
  loadStickers();
}

exitZoneBtn.addEventListener('click', () => {
  currentPrivateZone = null;
  currentZoneName.textContent = '公共区域';
  exitZoneBtn.classList.add('hidden');
  
  Object.keys(stickers).forEach(id => {
    removeSticker(id);
    delete stickers[id];
  });
  
  loadStickers();
});

document.querySelectorAll('.modal-close').forEach(btn => {
  btn.addEventListener('click', () => {
    templateModal.classList.add('hidden');
    zoneModal.classList.add('hidden');
    passwordModal.classList.add('hidden');
    drawingModal.classList.add('hidden');
  });
});

templateModal.addEventListener('click', (e) => {
  if (e.target === templateModal) {
    templateModal.classList.add('hidden');
  }
});

zoneModal.addEventListener('click', (e) => {
  if (e.target === zoneModal) {
    zoneModal.classList.add('hidden');
  }
});

drawingModal.addEventListener('click', (e) => {
  if (e.target === drawingModal) {
    drawingModal.classList.add('hidden');
    pendingDrawingStickerId = null;
  }
});

async function init() {
  await loadStickers();
  initWebSocket();
}

init();
