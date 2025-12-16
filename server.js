const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  },
  transports: ["polling", "websocket"],
  allowEIO3: true
});

const SAFE_ZONES=[0,8,13,21,26,34,39,47];
const COLORS=["red","green","blue","yellow"];
const POINTS=[50,25,5,1];

let queue=[];
let games={};
let globalRanking={};
let countryRanking={};
let lastRoll={};

/* ================= SOCKET ================= */
io.on("connection",socket=>{
  console.log("🟢 CONNECT",socket.id);

  socket.on("find_match",user=>{
    if(queue.find(s=>s.id===socket.id)) return;
    socket.user=user;
    queue.push(socket);

    if(queue.length>=2){
      const players=queue.length>=4?queue.splice(0,4):queue.splice(0,2);
      const roomId="room_"+Date.now();

      games[roomId]={
        players:players.map((s,i)=>({
          id:s.id,
          user:s.user,
          color:COLORS[i],
          position:-1,
          sixCount:0,
          finished:false,
          rank:null,
          bot:false
        })),
        turn:0,
        finishedCount:0
      };

      players.forEach(s=>s.join(roomId));
      io.to(roomId).emit("match_found",{roomId});

      /* BOT JIKA SOLO */
      if(players.length===1){
        setTimeout(()=>{
          addBot(roomId);
          io.to(roomId).emit("game_state",games[roomId]);
        },5000);
      }
    }
  });

  socket.on("join_room",({roomId})=>{
    const game=games[roomId];
    if(game) io.to(roomId).emit("game_state",game);
  });

  socket.on("roll_dice",({roomId})=>{
    const game=games[roomId];
    if(!game) return;

    const current=game.players[game.turn];
    if(current.finished) return;

    /* ANTI CHEAT TURN */
    if(!current.bot && current.id!==socket.id) return;

    /* ANTI SPAM */
    const now=Date.now();
    if(lastRoll[current.id] && now-lastRoll[current.id]<1000) return;
    lastRoll[current.id]=now;

    const dice=Math.floor(Math.random()*6)+1;

    if(dice===6) current.sixCount++;
    else current.sixCount=0;

    if(current.sixCount>2){
      current.sixCount=0;
      nextTurn(game);
      io.to(roomId).emit("dice_result",{player:current.user.username,dice,blocked:true});
      io.to(roomId).emit("game_state",game);
      return;
    }

    if(current.position===-1 && dice===6){
      current.position=0;
    }else if(current.position>=0 && current.position+dice<=51){
      current.position+=dice;
    }

    if(current.position===51 && !current.finished){
      current.finished=true;
      current.rank=++game.finishedCount;
      const point=POINTS[current.rank-1]||0;

      globalRanking[current.user.username]=(globalRanking[current.user.username]||0)+point;
      countryRanking[current.user.countryName]=(countryRanking[current.user.countryName]||0)+point;

      io.emit("leaderboard_update",{global:globalRanking,country:countryRanking});
      io.to(roomId).emit("player_finish",{player:current.user.username,rank:current.rank,point});
    }

    if(current.position>=0 && !SAFE_ZONES.includes(current.position)){
      game.players.forEach(p=>{
        if(p.id!==current.id && !p.finished && p.position===current.position){
          p.position=-1;
          p.sixCount=0;
          io.to(roomId).emit("kill",{killer:current.user.username,victim:p.user.username});
        }
      });
    }

    if(dice!==6) nextTurn(game);

    io.to(roomId).emit("dice_result",{player:current.user.username,dice});
    io.to(roomId).emit("game_state",game);

    if(game.finishedCount===game.players.length){
      io.to(roomId).emit("game_over");
      delete games[roomId];
    }
  });

  socket.on("disconnect",()=>{
    queue=queue.filter(s=>s.id!==socket.id);
  });
});

/* ================= BOT ================= */
function addBot(roomId){
  const game=games[roomId];
  if(!game) return;
  game.players.push({
    id:"BOT_"+Date.now(),
    user:{username:"BOT",countryName:"AI"},
    color:"gray",
    position:-1,
    sixCount:0,
    finished:false,
    rank:null,
    bot:true
  });
}

/* ================= TURN ================= */
function nextTurn(game){
  do{
    game.turn=(game.turn+1)%game.players.length;
  }while(game.players[game.turn].finished);
}

/* ================= BOT AUTO ROLL ================= */
setInterval(()=>{
  Object.keys(games).forEach(roomId=>{
    const game=games[roomId];
    const p=game.players[game.turn];
    if(p && p.bot){
      io.to(roomId).emit("roll_dice",{roomId});
    }
  });
},3000);

/* ================= DEPLOY PORT ================= */
const PORT=process.env.PORT||3000;
server.listen(PORT,()=>console.log("✅ Server running on",PORT));
