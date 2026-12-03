
// Get HTML elements
const statusElement = document.getElementById("status");
const messagesElement = document.getElementById("messages");
const messageInput = document.getElementById("messageInput");
const sendButton = document.getElementById("sendButton");

const roomInput = document.getElementById("roomInput");
const joinButton = document.getElementById("joinButton");
const roomStatus = document.getElementById("roomStatus");

const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");

const startCameraButton =
    document.getElementById("startCameraButton");

const startCallButton =
    document.getElementById("startCallButton");

const callStatus = document.getElementById("callStatus");

// Application state
let currentRoom = null;
let localStream = null;
let peerConnection = null;
let pendingCandidates = [];
let signalQueue = Promise.resolve();

// STUN server configuration
const configuration = {
    iceServers: [
        {
            urls: "stun:stun.l.google.com:19302"
        }
    ]
};

// Connect to WebSocket server
const protocol =
    window.location.protocol === "https:" ? "wss:" : "ws:";

const socket = new WebSocket(
    `${protocol}//${window.location.host}`
);

// Send structured messages
function sendSignal(data) {
    if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(data));
    }
}

// WebSocket connected
socket.onopen = () => {
    statusElement.textContent = "Connected";
    statusElement.style.color = "#4ade80";

    addMessage("Connected to ConnectNow server!");
};

// Receive server messages in order
socket.onmessage = (event) => {
    signalQueue = signalQueue
        .then(() => handleMessage(JSON.parse(event.data)))
        .catch((error) => {
            console.error("Signalling error:", error);
            callStatus.textContent = "Call error";
            closePeerConnection();
        });
};

async function handleMessage(data) {

    console.log("Received:", data.type);

    if (data.type === "joined") {
        closePeerConnection();

        currentRoom = data.roomId;

        roomStatus.textContent =
            "Joined meeting: " + currentRoom;

        messagesElement.replaceChildren();

        addMessage("You joined meeting " + currentRoom);

        callStatus.textContent = "Ready to call";
    }

    else if (data.type === "chat") {
        addMessage("Participant: " + data.message);
    }

    else if (data.type === "room-full") {
        alert("This meeting already has two participants.");
    }

    else if (data.type === "peer-unavailable") {
        closePeerConnection();

        callStatus.textContent =
            "Waiting for another participant";
    }

    // Receive SDP offer
    else if (data.type === "offer") {

        if (!localStream) {
            await startCamera();
        }

        if (!localStream) return;

        const pc = createPeerConnection();

        await pc.setRemoteDescription(data.offer);

        await flushCandidates();

        const answer = await pc.createAnswer();

        await pc.setLocalDescription(answer);

        sendSignal({
            type: "answer",
            answer: pc.localDescription
        });

        console.log("SDP Answer sent");
    }

    // Receive SDP answer
    else if (data.type === "answer") {

        if (!peerConnection) return;

        await peerConnection.setRemoteDescription(
            data.answer
        );

        await flushCandidates();

        console.log("SDP Answer received");
    }

    // Receive ICE candidate
    else if (data.type === "ice-candidate") {

        if (
            peerConnection &&
            peerConnection.remoteDescription
        ) {
            await peerConnection.addIceCandidate(
                data.candidate
            );
        } else {
            pendingCandidates.push(data.candidate);
        }
    }

    // Other participant disconnected
    else if (data.type === "peer-left") {
        closePeerConnection();

        callStatus.textContent = "Participant left";

        addMessage("Participant left the meeting");
    }
}

// WebSocket disconnected
socket.onclose = () => {
    statusElement.textContent = "Disconnected";
    statusElement.style.color = "#f87171";

    currentRoom = null;

    roomStatus.textContent = "Not in a meeting";

    closePeerConnection();

    callStatus.textContent = "Disconnected";
};

socket.onerror = (error) => {
    console.error("WebSocket error:", error);
};

// Join a meeting
joinButton.addEventListener("click", () => {
    const roomId = roomInput.value.trim();

    if (!roomId) {
        alert("Enter a meeting ID");
        return;
    }

    if (socket.readyState !== WebSocket.OPEN) {
        alert("Server is not connected");
        return;
    }

    sendSignal({
        type: "join",
        roomId: roomId
    });
});

// Send chat message
sendButton.addEventListener("click", () => {

    if (!currentRoom) {
        alert("Join a meeting first");
        return;
    }

    if (socket.readyState !== WebSocket.OPEN) return;

    const message = messageInput.value.trim();

    if (!message) return;

    sendSignal({
        type: "chat",
        message: message
    });

    addMessage("You: " + message);

    messageInput.value = "";
});

// Display chat messages
function addMessage(message) {

    const paragraph = document.createElement("p");

    paragraph.textContent = message;

    messagesElement.appendChild(paragraph);

    messagesElement.scrollTop =
        messagesElement.scrollHeight;
}

// Access camera and microphone
async function startCamera() {

    if (localStream) return;

    startCameraButton.disabled = true;

    try {
        localStream =
            await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: true
            });

        localVideo.srcObject = localStream;

        startCameraButton.textContent = "Camera Started";

        console.log("Camera and microphone started");

    } catch (error) {

        startCameraButton.disabled = false;

        console.error("Media access error:", error);

        alert("Unable to access camera: " + error.message);
    }
}

startCameraButton.addEventListener("click", startCamera);

// Create WebRTC peer connection
function createPeerConnection() {

    if (peerConnection) {
        return peerConnection;
    }

    const pc = new RTCPeerConnection(configuration);

    peerConnection = pc;

    startCallButton.disabled = true;

    callStatus.textContent = "Connecting call...";

    // Add camera and microphone tracks
    localStream.getTracks().forEach((track) => {
        pc.addTrack(track, localStream);
    });

    // Send newly discovered ICE candidates
    pc.onicecandidate = (event) => {

        if (event.candidate && peerConnection === pc) {
            sendSignal({
                type: "ice-candidate",
                candidate: event.candidate
            });
        }
    };

    // Receive remote audio and video
    pc.ontrack = (event) => {

        if (peerConnection !== pc) return;

        remoteVideo.srcObject = event.streams[0];

        console.log("Remote media received");
    };

    // Monitor connection state
    pc.onconnectionstatechange = () => {

        if (peerConnection !== pc) return;

        console.log(
            "WebRTC state:",
            pc.connectionState
        );

        callStatus.textContent =
            "Call status: " + pc.connectionState;

        if (pc.connectionState === "failed") {
            closePeerConnection();
            callStatus.textContent = "Connection failed";
        }
    };

    return pc;
}

// Process candidates received before SDP
async function flushCandidates() {

    const candidates = pendingCandidates;

    pendingCandidates = [];

    for (const candidate of candidates) {
        await peerConnection.addIceCandidate(candidate);
    }
}

// Start the call and create an offer
async function startCall() {

    if (!currentRoom) {
        alert("Join a meeting first");
        return;
    }

    if (!localStream) {
        alert("Start your camera first");
        return;
    }

    if (peerConnection) return;

    try {

        const pc = createPeerConnection();

        const offer = await pc.createOffer();

        await pc.setLocalDescription(offer);

        sendSignal({
            type: "offer",
            offer: pc.localDescription
        });

        console.log("SDP Offer sent");

    } catch (error) {

        console.error("Call error:", error);

        closePeerConnection();

        callStatus.textContent = "Unable to start call";
    }
}

startCallButton.addEventListener("click", startCall);

// Close peer connection
function closePeerConnection() {

    if (peerConnection) {
        const pc = peerConnection;

        peerConnection = null;

        pc.close();
    }

    pendingCandidates = [];

    remoteVideo.srcObject = null;

    startCallButton.disabled = false;
}
