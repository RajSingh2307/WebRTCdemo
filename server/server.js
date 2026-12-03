
const express = require("express");
const http = require("http");
const path = require("path");
const { WebSocketServer, WebSocket } = require("ws");

const app = express();
const server = http.createServer(app);

app.use(express.static(path.join(__dirname, "../public")));

const wss = new WebSocketServer({ server });

const rooms = new Map();

// Send a message to other participants in the room
function broadcast(socket, data) {
    const room = rooms.get(socket.roomId);

    if (!room) return;

    room.forEach((client) => {
        if (
            client !== socket &&
            client.readyState === WebSocket.OPEN
        ) {
            client.send(JSON.stringify(data));
        }
    });
}

// Remove a participant from a meeting
function leaveRoom(socket) {
    const roomId = socket.roomId;

    if (!roomId) return;

    const room = rooms.get(roomId);

    if (room) {
        room.delete(socket);

        broadcast(socket, {
            type: "peer-left"
        });

        if (room.size === 0) {
            rooms.delete(roomId);
        }
    }

    socket.roomId = null;

    console.log(`Participant left room: ${roomId}`);
}

// Handle WebSocket connections
wss.on("connection", (socket) => {
    console.log("A client connected!");

    socket.on("message", (message) => {

        let data;

        try {
            data = JSON.parse(message.toString());
        } catch {
            console.log("Invalid JSON received");
            return;
        }

        if (!data || typeof data !== "object") return;

        console.log("Message type:", data.type);

        // Join meeting
        if (data.type === "join") {

            if (typeof data.roomId !== "string") return;

            const roomId = data.roomId.trim();

            if (!roomId) return;

            if (socket.roomId === roomId) return;

            const existingRoom = rooms.get(roomId);

            // Limit this MVP to two participants
            if (existingRoom && existingRoom.size >= 2) {
                socket.send(JSON.stringify({
                    type: "room-full"
                }));
                return;
            }

            leaveRoom(socket);

            if (!rooms.has(roomId)) {
                rooms.set(roomId, new Set());
            }

            rooms.get(roomId).add(socket);

            socket.roomId = roomId;

            console.log(`Participant joined room: ${roomId}`);

            socket.send(JSON.stringify({
                type: "joined",
                roomId: roomId
            }));
        }

        // Chat messages
        else if (data.type === "chat") {
            if (typeof data.message !== "string") return;

            broadcast(socket, {
                type: "chat",
                message: data.message
            });
        }

        // WebRTC signalling
        else if (
            data.type === "offer" ||
            data.type === "answer" ||
            data.type === "ice-candidate"
        ) {
            const room = rooms.get(socket.roomId);

            if (!room || room.size !== 2) {
                socket.send(JSON.stringify({
                    type: "peer-unavailable"
                }));
                return;
            }

            broadcast(socket, data);

            console.log(`Forwarded ${data.type}`);
        }
    });

    socket.on("close", () => {
        leaveRoom(socket);
        console.log("A client disconnected!");
    });
});

const PORT = 3000;

server.listen(PORT, () => {
    console.log(`ConnectNow running on port ${PORT}`);
});
