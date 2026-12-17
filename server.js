// Ilha da Irmandade — servidor multiplayer (Socket.IO)
// Base: network-server.js do pacote battle_royale_scripts_completos.zip do Yan.
// Correções para hospedar e jogar com a equipe:
//  1. CORS liberado (antes só aceitava http://localhost:5173, então o jogo
//     aberto no celular da equipe nunca conectaria).
//  2. Movimento: o broadcast usava room.id (inexistente) em vez de roomId,
//     então ninguém via o outro andando.
//  3. Primeira posição sempre aceita (o jogador nasce longe do 0,0,0 e o
//     limite de velocidade travava o personagem dos outros no centro).
//  4. Evento player-shot repassado para a sala (tiro dos outros jogadores).
//  5. Rota "/" responde que está online (teste rápido e health check).

import { createServer } from "node:http";
import { Server } from "socket.io";

const httpServer = createServer((req, res) => {
  if (req.url === "/" || req.url === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Ilha da Irmandade: servidor multiplayer online. Cole este endereco na tela Jogar com amigos do jogo.");
    return;
  }
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Nao encontrado.");
});

const io = new Server(httpServer, {
  cors: {
    // Sem login nem cookies neste servidor: liberar a origem é o que permite
    // o jogo (aberto de qualquer aparelho) conectar. Para restringir depois,
    // defina CLIENT_ORIGIN com o endereço do jogo.
    origin: process.env.CLIENT_ORIGIN || "*",
    methods: ["GET", "POST"]
  }
});

const rooms = new Map();
const MAX_PLAYERS = 100;

function validText(value, max) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

io.on("connection", socket => {
  socket.on("join-match", ({ roomId, name } = {}) => {
    if (!validText(roomId, 40) || !validText(name, 20)) {
      socket.emit("server-error", "Dados inválidos");
      return;
    }

    // Se já estava numa sala, sai dela antes de entrar na nova.
    if (socket.data.roomId) removePlayer(socket);

    let room = rooms.get(roomId);
    if (!room) {
      room = { players: new Map(), state: "waiting" };
      rooms.set(roomId, room);
    }
    if (room.players.size >= MAX_PLAYERS) {
      socket.emit("server-error", "Sala cheia");
      return;
    }

    const player = {
      id: socket.id, name: name.trim(), x: 0, y: 0, z: 0,
      rotation: 0, health: 100, alive: true,
      lastMove: Date.now(), hasMoved: false, lastShot: 0
    };
    room.players.set(socket.id, player);
    socket.data.roomId = roomId;
    socket.join(roomId);
    socket.emit("match-joined", { roomId, players: [...room.players.values()] });
    socket.to(roomId).emit("player-joined", player);
  });

  socket.on("player-move", position => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    const player = room?.players.get(socket.id);
    if (!player || !player.alive || !position) return;

    const values = [position.x, position.y, position.z, position.rotation];
    if (!values.every(Number.isFinite)) return;

    const now = Date.now();
    if (player.hasMoved) {
      const elapsed = Math.max(0.05, (now - player.lastMove) / 1000);
      const distance = Math.hypot(position.x - player.x, position.z - player.z);
      // Limite simples contra teleporte, com folga para correr, pular,
      // cair de paraquedas e andar de carro.
      if (distance > 15 + elapsed * 40) return;
    }

    player.x = position.x;
    player.y = position.y;
    player.z = position.z;
    player.rotation = position.rotation;
    player.lastMove = now;
    player.hasMoved = true;
    socket.to(roomId).volatile.emit("player-moved", player);
  });

  socket.on("player-shot", shot => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    const player = room?.players.get(socket.id);
    if (!player || !player.alive) return;

    const now = Date.now();
    if (now - player.lastShot < 80) return; // no máximo ~12 tiros/segundo
    player.lastShot = now;

    // Repassa só números e textos curtos que o jogo mandar, com quem atirou.
    const clean = { id: socket.id, name: player.name };
    if (shot && typeof shot === "object") {
      for (const [key, value] of Object.entries(shot).slice(0, 12)) {
        if (Number.isFinite(value)) clean[key] = value;
        else if (typeof value === "string" && value.length <= 40) clean[key] = value;
      }
    }
    socket.to(roomId).emit("player-shot", clean);
  });

  socket.on("leave-match", () => removePlayer(socket));
  socket.on("disconnect", () => removePlayer(socket));
});

function removePlayer(socket) {
  const roomId = socket.data.roomId;
  const room = rooms.get(roomId);
  if (!room) return;
  room.players.delete(socket.id);
  socket.leave(roomId);
  socket.to(roomId).emit("player-left", socket.id);
  if (room.players.size === 0) rooms.delete(roomId);
  socket.data.roomId = null;
}

const PORT = Number(process.env.PORT || 3001);
httpServer.listen(PORT, () => console.log(`Ilha da Irmandade: Socket.IO ouvindo na porta ${PORT}`));
