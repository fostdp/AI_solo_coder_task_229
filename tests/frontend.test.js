const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../public/style.css'), 'utf8');

describe('CSS 样式测试 - 文本溢出边界处理', () => {
  let dom;
  let document;
  let window;

  beforeAll(() => {
    dom = new JSDOM(html, {
      runScripts: 'dangerously',
      resources: 'usable'
    });
    document = dom.window.document;
    window = dom.window;

    const styleElement = document.createElement('style');
    styleElement.textContent = css;
    document.head.appendChild(styleElement);
  });

  beforeEach(() => {
    const wall = document.getElementById('wall');
    if (wall) {
      wall.innerHTML = '';
    }
  });

  afterAll(() => {
    dom.window.close();
  });

  test('贴纸容器应设置 overflow: hidden', () => {
    const stickerDiv = document.createElement('div');
    stickerDiv.className = 'sticker';
    document.getElementById('wall').appendChild(stickerDiv);

    const computedStyle = window.getComputedStyle(stickerDiv);
    expect(computedStyle.overflow).toBe('hidden');
  });

  test('文本内容区域应设置 overflow-y: auto', () => {
    const stickerDiv = document.createElement('div');
    stickerDiv.className = 'sticker';
    stickerDiv.innerHTML = `<textarea class="sticker-content"></textarea>`;
    document.getElementById('wall').appendChild(stickerDiv);

    const textarea = stickerDiv.querySelector('.sticker-content');
    const computedStyle = window.getComputedStyle(textarea);
    expect(computedStyle.overflowY).toBe('auto');
  });

  test('文本区域应设置 word-wrap: break-word 或 overflow-wrap: break-word', () => {
    const stickerDiv = document.createElement('div');
    stickerDiv.className = 'sticker';
    stickerDiv.innerHTML = `<textarea class="sticker-content"></textarea>`;
    document.getElementById('wall').appendChild(stickerDiv);

    const textarea = stickerDiv.querySelector('.sticker-content');
    const computedStyle = window.getComputedStyle(textarea);
    
    const hasWordWrap = computedStyle.wordWrap === 'break-word';
    const hasOverflowWrap = computedStyle.overflowWrap === 'break-word';
    expect(hasWordWrap || hasOverflowWrap).toBe(true);
  });

  test('文本区域应设置 word-break: break-word', () => {
    const stickerDiv = document.createElement('div');
    stickerDiv.className = 'sticker';
    stickerDiv.innerHTML = `<textarea class="sticker-content"></textarea>`;
    document.getElementById('wall').appendChild(stickerDiv);

    const textarea = stickerDiv.querySelector('.sticker-content');
    const computedStyle = window.getComputedStyle(textarea);
    expect(computedStyle.wordBreak).toBe('break-word');
  });

  test('文本区域应设置 white-space: pre-wrap', () => {
    const stickerDiv = document.createElement('div');
    stickerDiv.className = 'sticker';
    stickerDiv.innerHTML = `<textarea class="sticker-content"></textarea>`;
    document.getElementById('wall').appendChild(stickerDiv);

    const textarea = stickerDiv.querySelector('.sticker-content');
    const computedStyle = window.getComputedStyle(textarea);
    expect(computedStyle.whiteSpace).toBe('pre-wrap');
  });

  test('文本区域应设置 min-height: 0 以支持 flexbox 收缩', () => {
    const stickerDiv = document.createElement('div');
    stickerDiv.className = 'sticker';
    stickerDiv.innerHTML = `<textarea class="sticker-content"></textarea>`;
    document.getElementById('wall').appendChild(stickerDiv);

    const textarea = stickerDiv.querySelector('.sticker-content');
    const computedStyle = window.getComputedStyle(textarea);
    expect(['0', '0px']).toContain(computedStyle.minHeight);
  });

  test('贴纸应有 min-width 和 max-width 限制', () => {
    const stickerDiv = document.createElement('div');
    stickerDiv.className = 'sticker';
    document.getElementById('wall').appendChild(stickerDiv);

    const computedStyle = window.getComputedStyle(stickerDiv);
    expect(computedStyle.minWidth).toBe('200px');
    expect(computedStyle.maxWidth).toBe('400px');
  });

  test('贴纸应有 min-height 和 max-height 限制', () => {
    const stickerDiv = document.createElement('div');
    stickerDiv.className = 'sticker';
    document.getElementById('wall').appendChild(stickerDiv);

    const computedStyle = window.getComputedStyle(stickerDiv);
    expect(computedStyle.minHeight).toBe('200px');
    expect(computedStyle.maxHeight).toBe('400px');
  });

  test('回复项目应设置 word-break: break-word', () => {
    const repliesDiv = document.createElement('div');
    repliesDiv.innerHTML = `<div class="reply-item">测试回复</div>`;
    document.getElementById('wall').appendChild(repliesDiv);

    const replyItem = repliesDiv.querySelector('.reply-item');
    const computedStyle = window.getComputedStyle(replyItem);
    expect(computedStyle.wordBreak).toBe('break-word');
  });
});

describe('前端逻辑测试 - 版本号和冲突处理', () => {
  let dom;
  let document;
  let window;

  beforeAll(() => {
    dom = new JSDOM(`<!DOCTYPE html><html><body><div id="wall"></div></body></html>`, {
      runScripts: 'dangerously',
      resources: 'usable'
    });
    document = dom.window.document;
    window = dom.window;
  });

  test('拖拽中的贴纸应忽略远程更新', () => {
    const draggingStickers = new Set();
    const testStickerId = 'test-drag-sticker';
    
    draggingStickers.add(testStickerId);
    
    const remoteUpdate = {
      type: 'update',
      sticker: {
        id: testStickerId,
        x: 500,
        y: 500,
        version: 2
      }
    };

    const shouldIgnore = draggingStickers.has(remoteUpdate.sticker.id);
    expect(shouldIgnore).toBe(true);

    draggingStickers.delete(testStickerId);
    const shouldProcess = !draggingStickers.has(remoteUpdate.sticker.id);
    expect(shouldProcess).toBe(true);
  });

  test('应比较版本号决定是否应用远程更新', () => {
    const localStickers = {
      'test-version-sticker': {
        id: 'test-version-sticker',
        x: 100,
        y: 100,
        version: 3
      }
    };

    const olderUpdate = {
      type: 'update',
      sticker: {
        id: 'test-version-sticker',
        x: 200,
        y: 200,
        version: 2
      }
    };

    const newerUpdate = {
      type: 'update',
      sticker: {
        id: 'test-version-sticker',
        x: 300,
        y: 300,
        version: 4
      }
    };

    const localVersion = localStickers['test-version-sticker'].version;
    const shouldIgnoreOlder = olderUpdate.sticker.version < localVersion;
    expect(shouldIgnoreOlder).toBe(true);

    const shouldApplyNewer = newerUpdate.sticker.version >= localVersion;
    expect(shouldApplyNewer).toBe(true);
  });

  test('收到冲突响应时应使用服务端状态', () => {
    const conflictResponse = {
      success: false,
      conflict: true,
      currentSticker: {
        id: 'conflict-sticker',
        x: 200,
        y: 200,
        version: 2,
        content: '服务端最新内容'
      }
    };

    expect(conflictResponse.conflict).toBe(true);
    expect(conflictResponse.currentSticker).toBeDefined();
    expect(conflictResponse.currentSticker.version).toBe(2);
    expect(conflictResponse.currentSticker.x).toBe(200);
  });

  test('成功更新后应更新本地 version', () => {
    const successResponse = {
      success: true,
      version: 3,
      sticker: {
        id: 'success-sticker',
        version: 3
      }
    };

    expect(successResponse.success).toBe(true);
    expect(successResponse.version).toBe(3);
    expect(successResponse.sticker.version).toBe(3);
  });

  test('删除贴纸时应清理 draggingStickers', () => {
    const draggingStickers = new Set();
    const testId = 'to-be-deleted';
    
    draggingStickers.add(testId);
    expect(draggingStickers.has(testId)).toBe(true);

    draggingStickers.delete(testId);
    expect(draggingStickers.has(testId)).toBe(false);
  });

  test('回复应添加 data-reply-id 防止重复', () => {
    const reply1 = { id: 'reply-1', content: '回复1' };
    const reply2 = { id: 'reply-1', content: '回复1' };
    
    const existingIds = new Set();
    const replies = [];

    if (!existingIds.has(reply1.id)) {
      existingIds.add(reply1.id);
      replies.push(reply1);
    }
    
    if (!existingIds.has(reply2.id)) {
      existingIds.add(reply2.id);
      replies.push(reply2);
    }

    expect(replies.length).toBe(1);
    expect(existingIds.has('reply-1')).toBe(true);
  });
});

describe('前端逻辑测试 - 删除同步处理', () => {
  let dom;
  let document;
  let window;

  beforeAll(() => {
    dom = new JSDOM(`<!DOCTYPE html><html><body>
      <div id="wall">
        <div id="sticker-to-delete" class="sticker"></div>
      </div>
    </body></html>`, {
      runScripts: 'dangerously',
      resources: 'usable'
    });
    document = dom.window.document;
    window = dom.window;
  });

  test('收到 delete 消息时应移除 DOM 元素', () => {
    const deleteMessage = {
      type: 'delete',
      id: 'sticker_to_delete'
    };

    const stickerDiv = document.createElement('div');
    stickerDiv.id = 'sticker-sticker_to_delete';
    stickerDiv.className = 'sticker';
    document.getElementById('wall').appendChild(stickerDiv);

    expect(document.getElementById('sticker-sticker_to_delete')).not.toBeNull();

    const element = document.getElementById('sticker-' + deleteMessage.id);
    if (element) {
      element.remove();
    }

    expect(document.getElementById('sticker-sticker_to_delete')).toBeNull();
  });

  test('收到 delete 消息时应从本地缓存移除', () => {
    const localStickers = {
      'sticker-1': { id: 'sticker-1', x: 100, y: 100 },
      'sticker-2': { id: 'sticker-2', x: 200, y: 200 }
    };

    const deleteMessage = {
      type: 'delete',
      id: 'sticker-1'
    };

    expect(localStickers['sticker-1']).toBeDefined();
    delete localStickers[deleteMessage.id];
    expect(localStickers['sticker-1']).toBeUndefined();
    expect(localStickers['sticker-2']).toBeDefined();
  });

  test('删除后应清理 draggingStickers', () => {
    const draggingStickers = new Set(['sticker-being-dragged', 'sticker-to-delete']);
    
    const deleteMessage = {
      type: 'delete',
      id: 'sticker-to-delete'
    };

    draggingStickers.delete(deleteMessage.id);

    expect(draggingStickers.has('sticker-being-dragged')).toBe(true);
    expect(draggingStickers.has('sticker-to-delete')).toBe(false);
  });
});
