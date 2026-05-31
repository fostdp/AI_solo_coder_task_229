process.on('uncaughtException', (err) => {
  console.error('未捕获的异常:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('未处理的 Promise 拒绝:', reason);
});

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const DATA_FILE = path.join(__dirname, 'data.json');
const EXPIRE_DAYS = 30;
const EXPIRE_MS = EXPIRE_DAYS * 24 * 60 * 60 * 1000;

let stickers = {};
let replies = {};
let privateZones = {};
let templates = {};

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
      stickers = data.stickers || {};
      replies = data.replies || {};
      privateZones = data.privateZones || {};
      templates = data.templates || {
        'template-1': {
          id: 'template-1',
          name: '待办清单',
          icon: '📝',
          defaultColor: '#FFEB3B',
          defaultContent: '☐ 任务1\n☐ 任务2\n☐ 任务3',
          tags: ['工作', '生活']
        },
        'template-2': {
          id: 'template-2',
          name: '读书笔记',
          icon: '📚',
          defaultColor: '#4CAF50',
          defaultContent: '📖 书名:\n\n✍️ 摘录:\n\n💡 感悟:',
          tags: ['学习', '阅读']
        },
        'template-3': {
          id: 'template-3',
          name: '心情记录',
          icon: '🎨',
          defaultColor: '#E91E63',
          defaultContent: '😊 今天的心情:\n\n🌸 感恩的事:\n\n✨ 期待的事:',
          tags: ['日记', '心情']
        },
        'template-4': {
          id: 'template-4',
          name: '灵感想法',
          icon: '💡',
          defaultColor: '#2196F3',
          defaultContent: '💭 想法:\n\n🔗 相关:\n\n📌 下一步:',
          tags: ['创意', '想法']
        }
      };
    }
  } catch (e) {
    console.error('Failed to load data:', e.message);
  }
}

function saveData() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ stickers, replies, privateZones, templates }, null, 2));
  } catch (e) {
    console.error('Failed to save data:', e.message);
  }
}

function cleanupExpiredStickers() {
  const now = Date.now();
  const expiredIds = [];
  
  Object.keys(stickers).forEach(id => {
    if (now - stickers[id].updated_at > EXPIRE_MS) {
      expiredIds.push(id);
    }
  });
  
  expiredIds.forEach(id => {
    delete stickers[id];
    delete replies[id];
    broadcast({ type: 'delete', id }, null);
  });
  
  if (expiredIds.length > 0) {
    console.log(`Cleaned up ${expiredIds.length} expired stickers`);
    saveData();
  }
}

loadData();
setInterval(saveData, 10000);
setInterval(cleanupExpiredStickers, 60 * 60 * 1000);

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '10mb' }));

app.get('/api/stickers', (req, res) => {
  const { tag, zone } = req.query;
  const result = {};
  
  Object.keys(stickers).forEach(id => {
    const sticker = stickers[id];
    
    if (zone) {
      if (sticker.privateZone !== zone) {
        return;
      }
    } else {
      if (sticker.privateZone) {
        return;
      }
    }
    
    if (tag && tag !== 'all') {
      if (!sticker.tags || !sticker.tags.includes(tag)) {
        return;
      }
    }
    
    result[id] = {
      ...sticker,
      replies: replies[id] || []
    };
  });
  
  res.json(result);
});

app.get('/api/stickers/tags', (req, res) => {
  const allTags = new Set();
  Object.keys(stickers).forEach(id => {
    if (stickers[id].tags) {
      stickers[id].tags.forEach(tag => allTags.add(tag));
    }
  });
  res.json({ tags: Array.from(allTags) });
});

app.post('/api/stickers', (req, res) => {
  const { id, x, y, width, height, content, color, version, clientId, tags, privateZone, drawingData, templateId } = req.body;
  const now = Date.now();
  
  if (stickers[id]) {
    if (version !== undefined && stickers[id].version !== undefined) {
      if (version < stickers[id].version) {
        return res.json({ 
          success: false, 
          conflict: true,
          currentSticker: {
            ...stickers[id],
            replies: replies[id] || []
          }
        });
      }
    }
    
    stickers[id] = {
      ...stickers[id],
      x, y, width, height, content, color,
      tags: tags || stickers[id].tags || [],
      drawingData: drawingData || stickers[id].drawingData,
      templateId: templateId || stickers[id].templateId,
      updated_at: now,
      version: (stickers[id].version || 0) + 1
    };
  } else {
    stickers[id] = {
      id, x, y, width, height, content, color,
      likes: 0,
      tags: tags || [],
      privateZone: privateZone || null,
      drawingData: drawingData || null,
      templateId: templateId || null,
      created_at: now,
      updated_at: now,
      version: 1
    };
  }
  
  saveData();
  res.json({ 
    success: true, 
    version: stickers[id].version,
    sticker: {
      ...stickers[id],
      replies: replies[id] || []
    }
  });
});

app.post('/api/stickers/:id/like', (req, res) => {
  const id = req.params.id;
  if (stickers[id]) {
    stickers[id].likes++;
    stickers[id].version = (stickers[id].version || 0) + 1;
    saveData();
    res.json({ success: true, likes: stickers[id].likes, version: stickers[id].version });
  } else {
    res.status(404).json({ error: 'Sticker not found' });
  }
});

app.post('/api/stickers/:id/reply', (req, res) => {
  const stickerId = req.params.id;
  const { id, content } = req.body;
  const now = Date.now();
  
  if (!stickers[stickerId]) {
    return res.status(404).json({ error: 'Sticker not found' });
  }
  
  if (!replies[stickerId]) {
    replies[stickerId] = [];
  }
  
  replies[stickerId].push({ id, content, created_at: now });
  stickers[stickerId].version = (stickers[stickerId].version || 0) + 1;
  saveData();
  res.json({ success: true, version: stickers[stickerId].version });
});

app.delete('/api/stickers/:id', (req, res) => {
  const id = req.params.id;
  if (stickers[id]) {
    delete stickers[id];
    delete replies[id];
    saveData();
    broadcast({ type: 'delete', id }, null);
    res.json({ success: true });
  } else {
    res.status(404).json({ error: 'Sticker not found' });
  }
});

app.get('/api/templates', (req, res) => {
  res.json({ templates });
});

app.post('/api/templates', (req, res) => {
  const { id, name, icon, defaultColor, defaultContent, tags } = req.body;
  templates[id] = {
    id, name, icon, defaultColor, defaultContent, tags: tags || [],
    isCustom: true,
    created_at: Date.now()
  };
  saveData();
  res.json({ success: true, template: templates[id] });
});

app.delete('/api/templates/:id', (req, res) => {
  const id = req.params.id;
  if (templates[id] && templates[id].isCustom) {
    delete templates[id];
    saveData();
    res.json({ success: true });
  } else {
    res.status(404).json({ error: 'Template not found or cannot delete' });
  }
});

app.get('/api/private-zones', (req, res) => {
  const zones = {};
  Object.keys(privateZones).forEach(id => {
    zones[id] = {
      id: privateZones[id].id,
      name: privateZones[id].name,
      hasPassword: !!privateZones[id].password
    };
  });
  res.json({ zones });
});

app.post('/api/private-zones', (req, res) => {
  const { id, name, password } = req.body;
  const now = Date.now();
  
  if (privateZones[id]) {
    return res.status(400).json({ error: 'Zone already exists' });
  }
  
  privateZones[id] = {
    id,
    name,
    password: password ? hashPassword(password) : null,
    created_at: now,
    updated_at: now
  };
  
  saveData();
  res.json({ success: true, zone: privateZones[id] });
});

app.post('/api/private-zones/:id/access', (req, res) => {
  const zoneId = req.params.id;
  const { password } = req.body;
  
  if (!privateZones[zoneId]) {
    return res.status(404).json({ error: 'Zone not found' });
  }
  
  const zone = privateZones[zoneId];
  
  if (!zone.password) {
    return res.json({ success: true, granted: true });
  }
  
  if (hashPassword(password) === zone.password) {
    return res.json({ success: true, granted: true });
  }
  
  res.json({ success: false, granted: false, error: 'Wrong password' });
});

app.delete('/api/private-zones/:id', (req, res) => {
  const zoneId = req.params.id;
  const { password } = req.body;
  
  if (!privateZones[zoneId]) {
    return res.status(404).json({ error: 'Zone not found' });
  }
  
  const zone = privateZones[zoneId];
  
  if (zone.password && hashPassword(password) !== zone.password) {
    return res.status(401).json({ error: 'Wrong password' });
  }
  
  Object.keys(stickers).forEach(stickerId => {
    if (stickers[stickerId].privateZone === zoneId) {
      delete stickers[stickerId];
      delete replies[stickerId];
      broadcast({ type: 'delete', id: stickerId }, null);
    }
  });
  
  delete privateZones[zoneId];
  saveData();
  res.json({ success: true });
});

const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      broadcast(data, ws);
    } catch (e) {
      console.error('Message parse error:', e);
    }
  });
  
  ws.on('close', () => {
    clients.delete(ws);
  });
});

function broadcast(data, excludeWs) {
  clients.forEach((client) => {
    if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
      try {
        client.send(JSON.stringify(data));
      } catch (e) {
        console.error('Broadcast error:', e);
      }
    }
  });
}

const PORT = 8080;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
