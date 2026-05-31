const request = require('supertest');
const http = require('http');
const express = require('express');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');

const TEST_DATA_FILE = path.join(__dirname, 'test-data.json');

let testStickers = {};
let testReplies = {};

function createTestApp() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocket.Server({ noServer: true });

  const EXPIRE_DAYS = 7;
  const EXPIRE_MS = EXPIRE_DAYS * 24 * 60 * 60 * 1000;

  function loadData() {
    try {
      if (fs.existsSync(TEST_DATA_FILE)) {
        const data = JSON.parse(fs.readFileSync(TEST_DATA_FILE, 'utf-8'));
        testStickers = data.stickers || {};
        testReplies = data.replies || {};
      }
    } catch (e) {
      console.error('Failed to load data:', e.message);
    }
  }

  function saveData() {
    try {
      fs.writeFileSync(TEST_DATA_FILE, JSON.stringify({ stickers: testStickers, replies: testReplies }, null, 2));
    } catch (e) {
      console.error('Failed to save data:', e.message);
    }
  }

  const clients = new Set();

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

  app.use(express.json());

  app.get('/api/stickers', (req, res) => {
    const result = {};
    Object.keys(testStickers).forEach(id => {
      result[id] = {
        ...testStickers[id],
        replies: testReplies[id] || []
      };
    });
    res.json(result);
  });

  app.post('/api/stickers', (req, res) => {
    const { id, x, y, width, height, content, color, version } = req.body;
    const now = Date.now();
    
    if (testStickers[id]) {
      if (version !== undefined && testStickers[id].version !== undefined) {
        if (version < testStickers[id].version) {
          return res.json({ 
            success: false, 
            conflict: true,
            currentSticker: {
              ...testStickers[id],
              replies: testReplies[id] || []
            }
          });
        }
      }
      
      testStickers[id] = {
        ...testStickers[id],
        x, y, width, height, content, color,
        updated_at: now,
        version: (testStickers[id].version || 0) + 1
      };
    } else {
      testStickers[id] = {
        id, x, y, width, height, content, color,
        likes: 0,
        created_at: now,
        updated_at: now,
        version: 1
      };
    }
    
    saveData();
    res.json({ 
      success: true, 
      version: testStickers[id].version,
      sticker: {
        ...testStickers[id],
        replies: testReplies[id] || []
      }
    });
  });

  app.post('/api/stickers/:id/like', (req, res) => {
    const id = req.params.id;
    if (testStickers[id]) {
      testStickers[id].likes++;
      testStickers[id].version = (testStickers[id].version || 0) + 1;
      saveData();
      res.json({ success: true, likes: testStickers[id].likes, version: testStickers[id].version });
    } else {
      res.status(404).json({ error: 'Sticker not found' });
    }
  });

  app.post('/api/stickers/:id/reply', (req, res) => {
    const stickerId = req.params.id;
    const { id, content } = req.body;
    const now = Date.now();
    
    if (!testStickers[stickerId]) {
      return res.status(404).json({ error: 'Sticker not found' });
    }
    
    if (!testReplies[stickerId]) {
      testReplies[stickerId] = [];
    }
    
    testReplies[stickerId].push({ id, content, created_at: now });
    testStickers[stickerId].version = (testStickers[stickerId].version || 0) + 1;
    saveData();
    res.json({ success: true, version: testStickers[stickerId].version });
  });

  app.delete('/api/stickers/:id', (req, res) => {
    const id = req.params.id;
    if (testStickers[id]) {
      delete testStickers[id];
      delete testReplies[id];
      saveData();
      broadcast({ type: 'delete', id }, null);
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Sticker not found' });
    }
  });

  return { app, server };
}

let app;
let server;

beforeEach(() => {
  testStickers = {};
  testReplies = {};
  if (fs.existsSync(TEST_DATA_FILE)) {
    fs.unlinkSync(TEST_DATA_FILE);
  }
  const testApp = createTestApp();
  app = testApp.app;
  server = testApp.server;
});

afterEach(() => {
  if (fs.existsSync(TEST_DATA_FILE)) {
    fs.unlinkSync(TEST_DATA_FILE);
  }
  testStickers = {};
  testReplies = {};
});

describe('位置更新乐观锁测试', () => {
  const testSticker = {
    id: 'test-sticker-1',
    x: 100,
    y: 100,
    width: 250,
    height: 250,
    content: '测试内容',
    color: '#FFEB3B'
  };

  test('新建贴纸应返回 version=1', async () => {
    const response = await request(server)
      .post('/api/stickers')
      .send(testSticker)
      .expect(200);

    expect(response.body.success).toBe(true);
    expect(response.body.version).toBe(1);
    expect(response.body.sticker.version).toBe(1);
  });

  test('更新贴纸时 version 应自增', async () => {
    await request(server).post('/api/stickers').send(testSticker);

    const updatedSticker = { ...testSticker, x: 200, y: 200, version: 1 };
    const response = await request(server)
      .post('/api/stickers')
      .send(updatedSticker)
      .expect(200);

    expect(response.body.success).toBe(true);
    expect(response.body.version).toBe(2);
    expect(response.body.sticker.x).toBe(200);
    expect(response.body.sticker.y).toBe(200);
  });

  test('使用过期 version 更新应返回 conflict', async () => {
    await request(server).post('/api/stickers').send(testSticker);

    const update1 = { ...testSticker, x: 200, version: 1 };
    await request(server).post('/api/stickers').send(update1);

    const update2 = { ...testSticker, x: 300, version: 1 };
    const response = await request(server)
      .post('/api/stickers')
      .send(update2)
      .expect(200);

    expect(response.body.success).toBe(false);
    expect(response.body.conflict).toBe(true);
    expect(response.body.currentSticker).toBeDefined();
    expect(response.body.currentSticker.x).toBe(200);
    expect(response.body.currentSticker.version).toBe(2);
  });

  test('使用正确的 version 能成功更新', async () => {
    await request(server).post('/api/stickers').send(testSticker);

    const update1 = { ...testSticker, x: 200, version: 1 };
    const resp1 = await request(server).post('/api/stickers').send(update1);

    const update2 = { ...testSticker, x: 300, y: 300, version: resp1.body.version };
    const resp2 = await request(server).post('/api/stickers').send(update2);

    expect(resp2.body.success).toBe(true);
    expect(resp2.body.version).toBe(3);
    expect(resp2.body.sticker.x).toBe(300);
    expect(resp2.body.sticker.y).toBe(300);
  });

  test('多个客户端同时更新只有第一个成功', async () => {
    await request(server).post('/api/stickers').send(testSticker);

    const client1Update = { ...testSticker, x: 150, y: 150, version: 1 };
    const client2Update = { ...testSticker, x: 250, y: 250, version: 1 };

    const [resp1, resp2] = await Promise.all([
      request(server).post('/api/stickers').send(client1Update),
      request(server).post('/api/stickers').send(client2Update)
    ]);

    const successResp = resp1.body.success ? resp1 : resp2;
    const conflictResp = resp1.body.success ? resp2 : resp1;

    expect(successResp.body.success).toBe(true);
    expect(conflictResp.body.success).toBe(false);
    expect(conflictResp.body.conflict).toBe(true);

    const finalResp = await request(server).get('/api/stickers');
    const sticker = finalResp.body['test-sticker-1'];
    expect(sticker.version).toBe(2);
  });

  test('点赞会递增 version', async () => {
    await request(server).post('/api/stickers').send(testSticker);

    const response = await request(server)
      .post('/api/stickers/test-sticker-1/like')
      .expect(200);

    expect(response.body.success).toBe(true);
    expect(response.body.likes).toBe(1);
    expect(response.body.version).toBe(2);
  });

  test('回复会递增 version', async () => {
    await request(server).post('/api/stickers').send(testSticker);

    const response = await request(server)
      .post('/api/stickers/test-sticker-1/reply')
      .send({ id: 'reply-1', content: '测试回复' })
      .expect(200);

    expect(response.body.success).toBe(true);
    expect(response.body.version).toBe(2);
  });
});

describe('服务端删除同步测试', () => {
  const testSticker = {
    id: 'test-sticker-delete',
    x: 100,
    y: 100,
    width: 250,
    height: 250,
    content: '要删除的贴纸',
    color: '#F44336'
  };

  test('删除贴纸应返回 success', async () => {
    await request(server).post('/api/stickers').send(testSticker);

    const response = await request(server)
      .delete('/api/stickers/test-sticker-delete')
      .expect(200);

    expect(response.body.success).toBe(true);

    const getResp = await request(server).get('/api/stickers');
    expect(getResp.body['test-sticker-delete']).toBeUndefined();
  });

  test('删除不存在的贴纸应返回 404', async () => {
    const response = await request(server)
      .delete('/api/stickers/non-existent-id')
      .expect(404);

    expect(response.body.error).toBe('Sticker not found');
  });

  test('删除贴纸时应同时删除关联的回复', async () => {
    await request(server).post('/api/stickers').send(testSticker);

    await request(server)
      .post('/api/stickers/test-sticker-delete/reply')
      .send({ id: 'reply-1', content: '回复1' });

    await request(server)
      .post('/api/stickers/test-sticker-delete/reply')
      .send({ id: 'reply-2', content: '回复2' });

    await request(server).delete('/api/stickers/test-sticker-delete');

    const getResp = await request(server).get('/api/stickers');
    expect(Object.keys(getResp.body).length).toBe(0);
  });
});

describe('获取贴纸测试', () => {
  test('获取所有贴纸应包含完整数据', async () => {
    const sticker1 = {
      id: 'sticker-1',
      x: 100,
      y: 100,
      width: 250,
      height: 250,
      content: '贴纸1',
      color: '#2196F3'
    };

    const sticker2 = {
      id: 'sticker-2',
      x: 400,
      y: 100,
      width: 250,
      height: 250,
      content: '贴纸2',
      color: '#9C27B0'
    };

    await request(server).post('/api/stickers').send(sticker1);
    await request(server).post('/api/stickers').send(sticker2);

    await request(server)
      .post('/api/stickers/sticker-1/reply')
      .send({ id: 'r1', content: '回复' });

    const response = await request(server).get('/api/stickers').expect(200);

    expect(response.body['sticker-1']).toBeDefined();
    expect(response.body['sticker-2']).toBeDefined();
    expect(response.body['sticker-1'].replies.length).toBe(1);
    expect(response.body['sticker-1'].replies[0].content).toBe('回复');
  });

  test('新建贴纸后可通过 GET 获取', async () => {
    const newSticker = {
      id: 'new-sticker',
      x: 500,
      y: 300,
      width: 250,
      height: 250,
      content: '新建的贴纸',
      color: '#4CAF50'
    };

    await request(server).post('/api/stickers').send(newSticker);

    const response = await request(server).get('/api/stickers');
    expect(response.body['new-sticker']).toBeDefined();
    expect(response.body['new-sticker'].content).toBe('新建的贴纸');
    expect(response.body['new-sticker'].version).toBe(1);
  });
});
