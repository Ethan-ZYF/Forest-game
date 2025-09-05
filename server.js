const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 游戏状态
let gameState = {
  phase: 'waiting', // waiting, free, hunting, evolution, ended
  round: 0,
  players: {},
  phaseTimeLeft: 0,
  currentAuction: null,
  roomPassword: 'forest2024', // 默认房间密码
  phaseTimer: null
};

// 数据持久化文件路径
const GAME_STATE_FILE = path.join(__dirname, 'game_state.json');

// 保存游戏状态到文件
function saveGameState() {
  try {
    const stateToSave = { ...gameState };
    // 移除定时器引用，因为无法序列化
    delete stateToSave.phaseTimer;
    fs.writeFileSync(GAME_STATE_FILE, JSON.stringify(stateToSave, null, 2));
  } catch (error) {
    console.error('保存游戏状态失败:', error);
  }
}

// 从文件加载游戏状态
function loadGameState() {
  try {
    if (fs.existsSync(GAME_STATE_FILE)) {
      const data = fs.readFileSync(GAME_STATE_FILE, 'utf8');
      const savedState = JSON.parse(data);
      // 恢复游戏状态，但保持定时器为null
      gameState = { ...savedState, phaseTimer: null };
      console.log('游戏状态已从文件恢复');
      return true;
    }
  } catch (error) {
    console.error('加载游戏状态失败:', error);
  }
  return false;
}

// 清除游戏状态文件
function clearGameState() {
  try {
    if (fs.existsSync(GAME_STATE_FILE)) {
      fs.unlinkSync(GAME_STATE_FILE);
    }
  } catch (error) {
    console.error('清除游戏状态文件失败:', error);
  }
}

// 启动时尝试加载游戏状态
loadGameState();

// 身份卡定义
const IDENTITIES = [
  '黑桃K', '黑桃Q', '黑桃J',
  '红桃K', '红桃Q', '红桃J', 
  '梅花K', '梅花Q', '梅花J',
  'JOKER'
];

// 技能卡定义
const SKILLS = {
  round1: [
    { id: 'eagle_eye', name: '鹰眼', description: '可秘密查看任意一名玩家身份' },
    { id: 'bloodthirsty', name: '嗜血', description: '捕食获胜额外+2生命值，失败方额外-2' },
    { id: 'mutation', name: '基因突变', description: '竞拍技能时支付生命值减少3点' }
  ],
  round2: [
    { id: 'amphibious', name: '两栖', description: '同字母不同花色时无视花色克制' },
    { id: 'parasite', name: '寄生', description: '宿主获得生命值时同步获得等量' },
    { id: 'dodge', name: '闪避', description: '被捕食时可转移目标到下一顺位' },
    { id: 'extinction', name: '物种消亡', description: '指定花色所有玩家失去5点生命值' }
  ],
  round3: [
    { id: 'three_headed', name: '三头犬', description: '可同时指定最多3名玩家捕食' },
    { id: 'scapegoat', name: '替罪羊', description: '可替代其他玩家成为被捕食方' },
    { id: 'wolf_king', name: '狼王号召', description: '选择两名小狼强制跟随捕食' }
  ]
};

// 捕食规则
function canEat(attacker, defender) {
  if (attacker === 'JOKER') return true;
  if (defender === 'JOKER') return false;
  
  const attackerRank = attacker.slice(-1);
  const defenderRank = defender.slice(-1);
  const attackerSuit = attacker.slice(0, 2);
  const defenderSuit = defender.slice(0, 2);
  
  // K > Q > J > K 循环
  const rankOrder = { 'K': 3, 'Q': 2, 'J': 1 };
  const suitOrder = { '黑桃': 3, '红桃': 2, '梅花': 1 };
  
  if (attackerRank !== defenderRank) {
    return rankOrder[attackerRank] > rankOrder[defenderRank];
  } else {
    return suitOrder[attackerSuit] > suitOrder[defenderSuit];
  }
}

// 获取生命值变化
function getLifeChange(round) {
  const changes = {
    1: 2,
    2: 3,
    3: 4,
    4: 6
  };
  return changes[round] || 2;
}

// 初始化玩家
function initializePlayer(playerId, playerName) {
  const identities = [...IDENTITIES];
  const randomIdentity = identities[Math.floor(Math.random() * identities.length)];
  
  return {
    id: playerId,
    name: playerName,
    identity: randomIdentity,
    life: 20,
    huntingCards: Array.from({length: 10}, (_, i) => i + 1), // 1-10号捕食卡
    skills: [],
    receivedLife: 0, // 从其他玩家获得的生命值
    isAlive: true,
    hasHunted: false,
    hasBeenHunted: false
  };
}

// 开始游戏
function startGame() {
  const playerIds = Object.keys(gameState.players);
  if (playerIds.length !== 10) return false;
  
  // 重新分配身份
  const identities = [...IDENTITIES];
  playerIds.forEach(playerId => {
    const randomIndex = Math.floor(Math.random() * identities.length);
    gameState.players[playerId].identity = identities.splice(randomIndex, 1)[0];
    gameState.players[playerId].life = 20;
    gameState.players[playerId].isAlive = true;
    gameState.players[playerId].skills = [];
    gameState.players[playerId].receivedLife = 0;
  });
  
  gameState.round = 1;
  gameState.phase = 'free';
  gameState.phaseTimeLeft = 300; // 5分钟自由阶段
  
  startPhaseTimer();
  saveGameState(); // 保存游戏状态
  io.emit('gameStarted', gameState);
  return true;
}

// 开始阶段计时器
function startPhaseTimer() {
  if (gameState.phaseTimer) {
    clearInterval(gameState.phaseTimer);
  }
  
  gameState.phaseTimer = setInterval(() => {
    gameState.phaseTimeLeft--;
    io.emit('phaseUpdate', { phase: gameState.phase, timeLeft: gameState.phaseTimeLeft });
    
    if (gameState.phaseTimeLeft <= 0) {
      nextPhase();
    }
  }, 1000);
}

// 进入下一阶段
function nextPhase() {
  if (gameState.phaseTimer) {
    clearInterval(gameState.phaseTimer);
    gameState.phaseTimer = null;
  }
  
  switch (gameState.phase) {
    case 'free':
      gameState.phase = 'hunting';
      gameState.phaseTimeLeft = 60; // 1分钟捕食阶段
      resetHuntingFlags();
      break;
    case 'hunting':
      if (gameState.round <= 2) {
        // 前两轮只有一个捕食阶段
        gameState.phase = 'evolution';
        gameState.phaseTimeLeft = 120; // 2分钟进化阶段
        startAuction();
      } else {
        // 后两轮有两个捕食阶段
        if (!gameState.players[Object.keys(gameState.players)[0]].hasHunted) {
          // 第一圈捕食
          gameState.phaseTimeLeft = 60;
          resetHuntingFlags();
        } else {
          // 第二圈捕食结束，进入进化阶段
          gameState.phase = 'evolution';
          gameState.phaseTimeLeft = 120;
          startAuction();
        }
      }
      break;
    case 'evolution':
      gameState.round++;
      if (gameState.round > 4) {
        gameState.phase = 'ended';
        endGame();
      } else {
        gameState.phase = 'free';
        gameState.phaseTimeLeft = 300;
      }
      break;
  }
  
  startPhaseTimer();
  saveGameState(); // 保存游戏状态
  io.emit('phaseChanged', { phase: gameState.phase, round: gameState.round, timeLeft: gameState.phaseTimeLeft });
}

// 重置捕食标志
function resetHuntingFlags() {
  Object.values(gameState.players).forEach(player => {
    player.hasHunted = false;
    player.hasBeenHunted = false;
  });
}

// 开始拍卖
function startAuction() {
  const currentSkills = gameState.round <= 2 ? SKILLS.round1 : 
                       gameState.round <= 3 ? SKILLS.round2 : SKILLS.round3;
  
  if (currentSkills.length > 0) {
    const skill = currentSkills[0];
    gameState.currentAuction = {
      skill: skill,
      highestBid: 0,
      highestBidder: null,
      timeLeft: 10
    };
    
    const auctionTimer = setInterval(() => {
      gameState.currentAuction.timeLeft--;
      io.emit('auctionUpdate', gameState.currentAuction);
      
      if (gameState.currentAuction.timeLeft <= 0) {
        clearInterval(auctionTimer);
        endAuction();
      }
    }, 1000);
    
    io.emit('auctionStarted', gameState.currentAuction);
  }
}

// 结束拍卖
function endAuction() {
  if (gameState.currentAuction && gameState.currentAuction.highestBidder) {
    const bidder = gameState.players[gameState.currentAuction.highestBidder];
    if (bidder && bidder.life >= gameState.currentAuction.highestBid) {
      bidder.life -= gameState.currentAuction.highestBid;
      bidder.skills.push(gameState.currentAuction.skill);
      io.emit('auctionWon', {
        player: bidder.name,
        skill: gameState.currentAuction.skill,
        cost: gameState.currentAuction.highestBid
      });
    }
  }
  
  gameState.currentAuction = null;
  io.emit('auctionEnded');
}

// 结束游戏
function endGame() {
  const alivePlayers = Object.values(gameState.players).filter(p => p.isAlive);
  const winner = alivePlayers.reduce((prev, current) => 
    (prev.life > current.life) ? prev : current
  );
  
  io.emit('gameEnded', { winner: winner, players: gameState.players });
}

// Socket.IO 连接处理
io.on('connection', (socket) => {
  console.log('玩家连接:', socket.id);
  
  // 玩家加入房间
  socket.on('joinRoom', (data) => {
    const { playerName, playerNumber, password, isReconnect } = data;
    
    if (password !== gameState.roomPassword) {
      socket.emit('joinError', '密码错误');
      return;
    }
    
    // 如果是重连，检查是否已有该玩家
    if (isReconnect) {
      const existingPlayer = Object.values(gameState.players).find(p => p.name === playerName);
      if (existingPlayer) {
        // 更新socket ID
        delete gameState.players[existingPlayer.id];
        gameState.players[socket.id] = { ...existingPlayer, id: socket.id };
        saveGameState();
        socket.emit('reconnectSuccess', { playerId: socket.id, gameState });
        io.emit('playerReconnected', { playerName, playerCount: Object.keys(gameState.players).length });
        return;
      }
    }
    
    if (Object.keys(gameState.players).length >= 10) {
      socket.emit('joinError', '房间已满');
      return;
    }
    
    if (gameState.phase !== 'waiting' && !isReconnect) {
      socket.emit('joinError', '游戏已开始');
      return;
    }
    
    gameState.players[socket.id] = initializePlayer(socket.id, playerName);
    saveGameState(); // 保存游戏状态
    socket.emit('joinSuccess', { playerId: socket.id, gameState });
    io.emit('playerJoined', { playerName, playerCount: Object.keys(gameState.players).length });
  });
  
  // 开始游戏
  socket.on('startGame', () => {
    if (Object.keys(gameState.players).length === 10) {
      startGame();
    }
  });
  
  // 捕食
  socket.on('hunt', (data) => {
    const { targetId, huntingCard } = data;
    const hunter = gameState.players[socket.id];
    const target = gameState.players[targetId];
    
    if (!hunter || !target || !hunter.isAlive || !target.isAlive) {
      socket.emit('huntError', '无效的捕食目标');
      return;
    }
    
    if (hunter.hasHunted) {
      socket.emit('huntError', '本阶段已捕食过');
      return;
    }
    
    if (!hunter.huntingCards.includes(huntingCard)) {
      socket.emit('huntError', '没有该捕食卡');
      return;
    }
    
    // 消耗捕食卡
    hunter.huntingCards = hunter.huntingCards.filter(card => card !== huntingCard);
    hunter.hasHunted = true;
    target.hasBeenHunted = true;
    
    const lifeChange = getLifeChange(gameState.round);
    const hunterWins = canEat(hunter.identity, target.identity);
    
    if (hunterWins) {
      hunter.life += lifeChange;
      target.life -= lifeChange;
    } else {
      hunter.life -= lifeChange;
      target.life += lifeChange;
    }
    
    // 检查淘汰
    if (target.life <= 0) {
      target.isAlive = false;
      target.life = 0;
      hunter.life += 3; // 淘汰奖励
      hunter.huntingCards.push(...target.huntingCards); // 获得所有捕食卡
    }
    
    io.emit('huntResult', {
      hunter: hunter.name,
      target: target.name,
      hunterWins,
      lifeChange,
      hunterLife: hunter.life,
      targetLife: target.life
    });
    
    saveGameState(); // 保存游戏状态
    io.emit('gameStateUpdate', gameState);
  });
  
  // 交易生命值
  socket.on('tradeLife', (data) => {
    const { targetId, amount } = data;
    const trader = gameState.players[socket.id];
    const target = gameState.players[targetId];
    
    if (!trader || !target || !trader.isAlive || !target.isAlive) {
      socket.emit('tradeError', '无效的交易目标');
      return;
    }
    
    if (trader.life < amount) {
      socket.emit('tradeError', '生命值不足');
      return;
    }
    
    if (target.receivedLife + amount > 10) {
      socket.emit('tradeError', '对方已达到生命值接收上限');
      return;
    }
    
    trader.life -= amount;
    target.life += amount;
    target.receivedLife += amount;
    
    io.emit('lifeTraded', {
      trader: trader.name,
      target: target.name,
      amount,
      traderLife: trader.life,
      targetLife: target.life
    });
    
    saveGameState(); // 保存游戏状态
    io.emit('gameStateUpdate', gameState);
  });
  
  // 交易捕食卡
  socket.on('tradeCard', (data) => {
    const { targetId, cardNumber } = data;
    const trader = gameState.players[socket.id];
    const target = gameState.players[targetId];
    
    if (!trader || !target || !trader.isAlive || !target.isAlive) {
      socket.emit('tradeError', '无效的交易目标');
      return;
    }
    
    if (!trader.huntingCards.includes(cardNumber)) {
      socket.emit('tradeError', '没有该捕食卡');
      return;
    }
    
    trader.huntingCards = trader.huntingCards.filter(card => card !== cardNumber);
    target.huntingCards.push(cardNumber);
    
    io.emit('cardTraded', {
      trader: trader.name,
      target: target.name,
      cardNumber,
      traderCards: trader.huntingCards,
      targetCards: target.huntingCards
    });
    
    saveGameState(); // 保存游戏状态
    io.emit('gameStateUpdate', gameState);
  });
  
  // 竞拍技能
  socket.on('bidSkill', (bidAmount) => {
    if (!gameState.currentAuction) {
      socket.emit('bidError', '当前没有进行中的拍卖');
      return;
    }
    
    const player = gameState.players[socket.id];
    if (!player || !player.isAlive) {
      socket.emit('bidError', '无效的玩家');
      return;
    }
    
    if (player.life < bidAmount) {
      socket.emit('bidError', '生命值不足');
      return;
    }
    
    if (bidAmount <= gameState.currentAuction.highestBid) {
      socket.emit('bidError', '出价必须高于当前最高价');
      return;
    }
    
    gameState.currentAuction.highestBid = bidAmount;
    gameState.currentAuction.highestBidder = socket.id;
    
    saveGameState(); // 保存游戏状态
    io.emit('bidPlaced', {
      player: player.name,
      amount: bidAmount
    });
  });
  
  // 玩家断开连接
  socket.on('disconnect', () => {
    console.log('玩家断开连接:', socket.id);
    if (gameState.players[socket.id]) {
      delete gameState.players[socket.id];
      saveGameState(); // 保存游戏状态
      io.emit('playerLeft', { playerCount: Object.keys(gameState.players).length });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`森林进化论服务器运行在端口 ${PORT}`);
  console.log(`访问 http://localhost:${PORT} 开始游戏`);
});
