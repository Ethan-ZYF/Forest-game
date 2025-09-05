// 游戏客户端逻辑
document.addEventListener('DOMContentLoaded', () => {
    new ForestGameClient();
});

class ForestGameClient {
    constructor() {
        this.socket = null;
        this.playerId = null;
        this.gameState = null;
        this.playerInfo = null; // 存储玩家信息用于重连

        this.initializeElements();
        this.bindEvents();
        this.loadPlayerInfo();
        this.connectToServer();
    }

    initializeElements() {
        // 屏幕/面板
        this.loginPanel = document.getElementById('loginPanel');
        this.roomPanel = document.getElementById('roomPanel');
        this.gamePanel = document.getElementById('gamePanel');

        // 登录元素
        this.playerNameInput = document.getElementById('playerName');
        this.roomPasswordInput = document.getElementById('roomPassword');
        this.joinRoomBtn = document.getElementById('joinRoomBtn');
        this.reconnectBtn = document.getElementById('reconnectBtn');
        this.loginError = document.getElementById('loginError');

        // 等待界面元素
        this.playerCountSpan = document.getElementById('playerCount');
        this.playersList = document.getElementById('playersList');
        this.readyBtn = document.getElementById('readyBtn');

        // 游戏界面元素
        this.currentPhaseSpan = document.getElementById('currentPhase');
        this.currentRoundSpan = document.getElementById('currentRound');
        this.phaseTimer = document.getElementById('phaseTimer');

        // 玩家信息元素
        this.myIdentity = document.getElementById('myIdentity');
        this.myLife = document.getElementById('myLife');
        this.myCards = document.getElementById('myCards');
        this.mySkills = document.getElementById('mySkills');

        // 其他玩家元素
        this.otherPlayers = document.getElementById('otherPlayers');

        // 交易模态框
        this.tradeModal = document.getElementById('tradeModal');
        this.tradeModalTitle = document.getElementById('tradeModalTitle');
        this.tradeLifeAmount = document.getElementById('tradeLifeAmount');
        this.tradeCardSelect = document.getElementById('tradeCardSelect');
        this.confirmTradeBtn = document.getElementById('confirmTradeBtn');
        this.cancelTradeBtn = document.getElementById('cancelTradeBtn');
        this.tradeTargetId = null;

        // 交易提案模态框
        this.tradeProposalModal = document.getElementById('tradeProposalModal');
        this.tradeProposalDetails = document.getElementById('tradeProposalDetails');
        this.acceptTradeBtn = document.getElementById('acceptTradeBtn');
        this.rejectTradeBtn = document.getElementById('rejectTradeBtn');
        this.currentTradeId = null;

        // 日志元素
        this.logContent = document.getElementById('logContent');
    }

    bindEvents() {
        this.joinRoomBtn.addEventListener('click', () => this.joinRoom());
        this.reconnectBtn.addEventListener('click', () => this.attemptReconnect());
        this.readyBtn.addEventListener('click', () => this.toggleReady());
        this.confirmTradeBtn.addEventListener('click', () => this.confirmTrade());
        this.cancelTradeBtn.addEventListener('click', () => this.closeTradeModal());
        this.acceptTradeBtn.addEventListener('click', () => this.respondToTrade(true));
        this.rejectTradeBtn.addEventListener('click', () => this.respondToTrade(false));
    }

    loadPlayerInfo() {
        const savedInfo = localStorage.getItem('forestGamePlayerInfo');
        if (savedInfo) {
            this.playerInfo = JSON.parse(savedInfo);
            this.playerNameInput.value = this.playerInfo.name || '';
            this.roomPasswordInput.value = this.playerInfo.password || '';
            this.reconnectBtn.style.display = 'inline-block';
        }
    }

    savePlayerInfo(name, password) {
        this.playerInfo = { name, password };
        localStorage.setItem('forestGamePlayerInfo', JSON.stringify(this.playerInfo));
    }

    connectToServer() {
        this.socket = io();

        this.socket.on('connect', () => {
            this.addLog('已连接到服务器', 'system');
            this.joinRoomBtn.disabled = false;
            if (this.playerInfo) this.reconnectBtn.disabled = false;
        });

        this.socket.on('disconnect', () => {
            this.addLog('与服务器断开连接', 'error');
        });

        this.socket.on('joinSuccess', (data) => {
            this.playerId = data.playerId;
            this.gameState = data.gameState;
            this.showPanel('roomPanel');
            this.updateWaitingScreen();
        });

        this.socket.on('reconnectSuccess', (data) => {
            this.playerId = data.playerId;
            this.gameState = data.gameState;
            this.showPanel('gamePanel');
            this.updateGameScreen();
            this.addLog('重连成功，游戏状态已恢复', 'system');
        });

        this.socket.on('joinError', (error) => this.showError(error));
        this.socket.on('tradeError', (error) => this.showError(error));

        this.socket.on('gameStateUpdate', (gameState) => {
            this.gameState = gameState;
            if (this.gamePanel.style.display === 'block') {
                this.updateGameScreen();
            } else if (this.roomPanel.style.display === 'block') {
                this.updateWaitingScreen();
            }
        });

        this.socket.on('gameStarted', (gameState) => {
            this.gameState = gameState;
            this.showPanel('gamePanel');
            this.updateGameScreen();
        });

        this.socket.on('newTradeProposal', (tradeDetails) => {
            this.showTradeProposal(tradeDetails);
        });

        this.socket.on('tradeResult', (trade) => {
            if (trade.status === 'completed') {
                this.addLog(`与 ${this.gameState.players[trade.proposerId].name} 的交易已完成`, 'trade');
            } else if (trade.status === 'rejected') {
                this.addLog(`你对 ${this.gameState.players[trade.targetId].name} 的交易被拒绝`, 'trade');
            }
            this.hideTradeProposal();
        });
    }

    joinRoom() {
        const playerName = this.playerNameInput.value.trim();
        const password = this.roomPasswordInput.value.trim();
        if (!playerName || !password) {
            this.showError('请输入昵称和房间密码');
            return;
        }
        this.savePlayerInfo(playerName, password);
        this.socket.emit('joinRoom', { playerName, password, isReconnect: false });
    }

    attemptReconnect() {
        if (!this.playerInfo) return;
        this.socket.emit('joinRoom', {
            playerName: this.playerInfo.name,
            password: this.playerInfo.password,
            isReconnect: true
        });
    }

    toggleReady() {
        this.socket.emit('toggleReady');
    }

    openTradeModal(targetId, targetName) {
        this.tradeTargetId = targetId;
        this.tradeModal.style.display = 'block';
        this.tradeModalTitle.textContent = `与 ${targetName} 交易`;

        const myPlayer = this.gameState.players[this.playerId];
        if (!myPlayer) return;

        this.tradeCardSelect.innerHTML = '<option value="">选择卡牌</option>';
        if (myPlayer.huntingCards) {
            myPlayer.huntingCards.forEach(card => {
                const option = document.createElement('option');
                option.value = card;
                option.textContent = `${card}号捕食卡`;
                this.tradeCardSelect.appendChild(option);
            });
        }
    }

    closeTradeModal() {
        this.tradeModal.style.display = 'none';
        this.tradeTargetId = null;
        this.tradeLifeAmount.value = '';
        this.tradeCardSelect.value = '';
    }

    confirmTrade() {
        const lifeAmount = parseInt(this.tradeLifeAmount.value);
        const cardNumber = parseInt(this.tradeCardSelect.value);

        if ((!lifeAmount || lifeAmount <= 0) && !cardNumber) {
            this.showError("请输入要交易的生命值或选择卡牌");
            return;
        }

        if (lifeAmount > 0) {
            this.socket.emit('proposeTrade', {
                targetId: this.tradeTargetId,
                tradeType: 'life',
                amount: lifeAmount
            });
        }

        if (cardNumber) {
            this.socket.emit('proposeTrade', {
                targetId: this.tradeTargetId,
                tradeType: 'card',
                cardNumber: cardNumber
            });
        }

        this.addLog(`已向 ${this.gameState.players[this.tradeTargetId].name} 发起交易...`);
        this.closeTradeModal();
    }

    showTradeProposal(tradeDetails) {
        this.currentTradeId = tradeDetails.tradeId;
        let detailsText = `${this.gameState.players[tradeDetails.proposerId].name} 想与你交易: `;
        if (tradeDetails.item.type === 'life') {
            detailsText += `${tradeDetails.item.amount}点生命`;
        } else {
            detailsText += `捕食卡 #${tradeDetails.item.cardNumber}`;
        }
        this.tradeProposalDetails.textContent = detailsText;
        this.tradeProposalModal.style.display = 'block';
    }

    hideTradeProposal() {
        this.tradeProposalModal.style.display = 'none';
        this.currentTradeId = null;
    }

    respondToTrade(accepted) {
        if (this.currentTradeId) {
            this.socket.emit('respondToTrade', {
                tradeId: this.currentTradeId,
                accepted: accepted
            });
            this.hideTradeProposal();
        }
    }

    showPanel(panelId) {
        [this.loginPanel, this.roomPanel, this.gamePanel].forEach(p => p.style.display = 'none');
        document.getElementById(panelId).style.display = 'block';
    }

    showError(message) {
        this.loginError.textContent = message;
        setTimeout(() => { this.loginError.textContent = ''; }, 5000);
    }


    updateWaitingScreen() {
        if (!this.gameState) return;
        this.playerCountSpan.textContent = Object.keys(this.gameState.players).length;
        this.playersList.innerHTML = '';
        Object.values(this.gameState.players).forEach(player => {
            const playerDiv = document.createElement('div');
            playerDiv.className = 'player-item';
            const readyStatus = player.isReady ? '已准备' : '未准备';
            const readyClass = player.isReady ? 'ready' : 'not-ready';
            playerDiv.innerHTML = `
                <span class="player-name">${player.name}</span>
                <span class="player-status ${readyClass}">${readyStatus}</span>
            `;
            this.playersList.appendChild(playerDiv);
        });
    }

    updateGameScreen() {
        if (!this.gameState) return;

        const myPlayer = this.gameState.players[this.playerId];
        if (!myPlayer) {
            // Maybe the player was kicked or the game ended
            this.showPanel('loginPanel');
            this.addLog("无法找到您的玩家数据，请重新加入。", "error");
            return;
        };

        // 更新我的信息
        this.myIdentity.textContent = myPlayer.identity || '未知';
        this.myLife.textContent = myPlayer.life;
        this.myCards.textContent = myPlayer.huntingCards ? myPlayer.huntingCards.join(', ') : '无';
        this.mySkills.textContent = myPlayer.skills && myPlayer.skills.length > 0 ?
            myPlayer.skills.map(skill => skill.name).join(', ') : '无';

        // 更新其他玩家
        this.updateOtherPlayers();

        // 更新阶段信息
        const phaseNames = { 'waiting': '等待中', 'free': '自由阶段', 'hunting': '捕食阶段', 'evolution': '进化阶段', 'ended': '游戏结束' };
        this.currentPhaseSpan.textContent = phaseNames[this.gameState.phase] || this.gameState.phase;
        this.currentRoundSpan.textContent = this.gameState.round;
    }

    updateOtherPlayers() {
        this.otherPlayers.innerHTML = '';
        Object.values(this.gameState.players).forEach(player => {
            if (player.id === this.playerId) return;

            const playerCard = document.createElement('div');
            playerCard.className = `player-card ${!player.isAlive ? 'eliminated' : ''}`;

            let playerInfoHtml = `<div class="player-name">${player.name}</div>`;
            // As per requirements, don't show other players' life
            // playerInfoHtml += `<div class="player-life">❤️ ${player.life}</div>`;
            playerInfoHtml += `<div class="player-status">${player.isAlive ? '存活' : '淘汰'}</div>`;

            playerCard.innerHTML = playerInfoHtml;

            if (player.isAlive) {
                playerCard.addEventListener('click', () => this.openTradeModal(player.id, player.name));
            }
            this.otherPlayers.appendChild(playerCard);
        });
    }

    addLog(message, type = 'info') {
        const logEntry = document.createElement('div');
        logEntry.className = `log-entry log-${type}`;
        const time = new Date().toLocaleTimeString();
        logEntry.innerHTML = `<span class="log-time">[${time}]</span> ${message}`;
        this.logContent.prepend(logEntry);
        if (this.logContent.children.length > 50) {
            this.logContent.lastChild.remove();
        }
    }
}
