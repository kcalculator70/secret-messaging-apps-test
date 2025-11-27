// js-call.js - WebRTC Calling Logic with Timer & History Fixed

const localVideo = document.getElementById('local-video');
const remoteVideo = document.getElementById('remote-video');
const callModal = document.getElementById('call-interface-modal');
const incomingCallModal = document.getElementById('incoming-call-modal');
const callStatus = document.getElementById('call-status');
const callPartnerName = document.getElementById('call-partner-name');

let localStream;
let peerConnection;
let currentCallRef;
let incomingCallData = null;
let callTimerInterval; // টাইমার ভেরিয়েবল
let callSeconds = 0; // কত সেকেন্ড কথা হয়েছে
let currentCallType = 'audio'; // 'audio' or 'video'
let currentFriendId = null; // যার সাথে কথা হচ্ছে তার আইডি

// STUN Servers
const servers = {
    iceServers: [
        { urls: ['stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] }
    ]
};

// --- হেল্পার ফাংশন: চ্যাট আইডি জেনারেট করা (মেসেজ সেভ করার জন্য) ---
function getChatId(uid1, uid2) {
    return [uid1, uid2].sort().join('_');
}

// --- হেল্পার ফাংশন: টাইমার ফরম্যাট (MM:SS) ---
function formatTime(totalSeconds) {
    const m = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
    const s = (totalSeconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
}

// --- হেল্পার ফাংশন: টাইমার শুরু করা ---
function startCallTimer() {
    clearInterval(callTimerInterval);
    callSeconds = 0;
    callStatus.textContent = "00:00";
    
    callTimerInterval = setInterval(() => {
        callSeconds++;
        callStatus.textContent = formatTime(callSeconds);
    }, 1000);
}

// --- UI আপডেট: অডিও বা ভিডিও কলের জন্য ---
function updateUIForCallType(isVideo) {
    if (isVideo) {
        // ভিডিও কল হলে ভিডিও এলিমেন্ট দেখাও
        localVideo.style.display = 'block';
        remoteVideo.style.display = 'block';
        localVideo.style.opacity = '1';
        callModal.classList.remove('audio-only-mode');
    } else {
        // অডিও কল হলে ভিডিও এলিমেন্ট লুকাও (কালো স্ক্রিন ফিক্স)
        localVideo.style.display = 'none';
        remoteVideo.style.display = 'none'; // অথবা অডিও কলের ব্যাকগ্রাউন্ড ইমেজ দেখাও
        callModal.classList.add('audio-only-mode');
        // এখানে চাইলে ডিফল্ট প্রোফাইল পিকচার বড় করে দেখানোর কোড যোগ করা যায়
    }
}

// 1. কল শুরু করার ফাংশন (Start Call)
async function startCall(isVideo) {
    if (typeof currentChatId === 'undefined' || !currentChatId) {
        alert("Please select a friend to call first!");
        return;
    }
    
    const friendId = currentChatId;
    currentFriendId = friendId;
    currentCallType = isVideo ? 'video' : 'audio';

    try {
        // নিজের ক্যামেরা/মাইক চালু করা
        // অডিও কলের জন্য video: false
        localStream = await navigator.mediaDevices.getUserMedia({ video: isVideo, audio: true });
        
        // UI আপডেট
        callModal.classList.remove('hidden');
        updateUIForCallType(isVideo);

        // ভিডিও এলিমেন্টে স্ট্রিম সেট করা (শুধু ভিডিও কলের জন্য)
        if (isVideo) {
            localVideo.srcObject = localStream;
        }

        // নামের টেক্সট সেট করা
        const chatHeaderName = document.getElementById('chat-header-name');
        if(chatHeaderName) {
            callPartnerName.textContent = chatHeaderName.textContent;
        } else {
            callPartnerName.textContent = "Friend";
        }
        
        callStatus.textContent = isVideo ? "Calling Video..." : "Calling Audio...";

        // Peer Connection তৈরি
        createPeerConnection(friendId);

        // Offer তৈরি করা
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);

        // Firebase এ কল রিকোয়েস্ট পাঠানো
        const callId = db.ref('calls').push().key;
        currentCallRef = db.ref(`calls/${friendId}/${callId}`);
        
        const myNameElement = document.getElementById('profile-view-name');
        const myName = myNameElement ? myNameElement.textContent : "Unknown";

        await currentCallRef.set({
            callerId: currentUser.uid,
            callerName: myName, 
            type: 'offer',
            isVideo: isVideo,
            sdp: JSON.stringify(peerConnection.localDescription)
        });

        listenForAnswer(friendId, callId);

    } catch (error) {
        console.error("Error starting call:", error);
        alert("Could not access camera/microphone. Please allow permissions.");
        endCall();
    }
}

// 2. Peer Connection সেটআপ
function createPeerConnection(partnerId) {
    peerConnection = new RTCPeerConnection(servers);

    // কানেকশন স্টেট মনিটর করা (টাইমার চালু করার জন্য)
    peerConnection.onconnectionstatechange = () => {
        if (peerConnection.connectionState === 'connected') {
            console.log("Call Connected!");
            startCallTimer(); // টাইমার চালু
        } else if (peerConnection.connectionState === 'disconnected' || peerConnection.connectionState === 'failed') {
            endCall();
        }
    };

    if(localStream) {
        localStream.getTracks().forEach(track => {
            peerConnection.addTrack(track, localStream);
        });
    }

    peerConnection.ontrack = (event) => {
        // রিমোট ভিডিও আসলে সেট করা
        if (currentCallType === 'video') {
            remoteVideo.srcObject = event.streams[0];
        }
    };

    peerConnection.onicecandidate = (event) => {
        if (event.candidate && currentCallRef) {
            currentCallRef.child('candidates').push(JSON.stringify(event.candidate));
        }
    };
}

// 3. ইনকামিং কল শোনা
function listenForIncomingCalls() {
    if (!currentUser) return;
    
    const myCallsRef = db.ref(`calls/${currentUser.uid}`);
    myCallsRef.off();

    myCallsRef.on('child_added', (snapshot) => {
        const data = snapshot.val();
        if (data && data.type === 'offer') {
            incomingCallData = { ...data, key: snapshot.key };
            // ইনকামিং কলের ধরন সেট করা
            currentCallType = data.isVideo ? 'video' : 'audio';
            currentFriendId = data.callerId; // কলারের আইডি সেভ রাখা
            
            showIncomingCallUI(data.callerName, data.isVideo);
        }
    });
    
    myCallsRef.on('child_removed', (snapshot) => {
         hideIncomingCallUI();
         // যদি কল রানিং না থাকে, তবে UI রিসেট করো
         if(callModal.classList.contains('hidden') === false && (!peerConnection || peerConnection.connectionState !== 'connected')) {
             endCallUI();
         }
    });
}

function showIncomingCallUI(name, isVideo) {
    const callerNameEl = document.getElementById('incoming-caller-name');
    const incomingText = document.querySelector('#incoming-call-modal p'); // "Incoming Video Call..." টেক্সট
    
    if(callerNameEl) callerNameEl.textContent = name;
    
    // টেক্সট আপডেট করা
    if(incomingText) {
        incomingText.textContent = isVideo ? "Incoming Video Call..." : "Incoming Audio Call...";
    }
    
    if(incomingCallModal) incomingCallModal.classList.remove('hidden');
}

function hideIncomingCallUI() {
    if(incomingCallModal) incomingCallModal.classList.add('hidden');
}

function endCallUI() {
    if(callModal) callModal.classList.add('hidden');
    callStatus.textContent = "Ended";
    if(localVideo) localVideo.srcObject = null;
    if(remoteVideo) remoteVideo.srcObject = null;
    
    // টাইমার বন্ধ করা
    clearInterval(callTimerInterval);
    callSeconds = 0;
}

// 4. কল রিসিভ করা (Answer Call)
const acceptBtn = document.getElementById('accept-call-btn');
if(acceptBtn) {
    acceptBtn.addEventListener('click', async () => {
        hideIncomingCallUI();
        callModal.classList.remove('hidden');
        callStatus.textContent = "Connecting...";
        
        try {
            const isVideo = incomingCallData.isVideo;
            currentCallType = isVideo ? 'video' : 'audio';
            updateUIForCallType(isVideo); // UI ফিক্স

            localStream = await navigator.mediaDevices.getUserMedia({ video: isVideo, audio: true });
            
            if (isVideo) {
                localVideo.srcObject = localStream;
            }

            peerConnection = new RTCPeerConnection(servers);
            
            // কানেকশন স্টেট মনিটর (রিসিভারের জন্য)
            peerConnection.onconnectionstatechange = () => {
                if (peerConnection.connectionState === 'connected') {
                    startCallTimer();
                }
                 else if (peerConnection.connectionState === 'disconnected') {
                    endCall();
                }
            };

            localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

            peerConnection.ontrack = (event) => {
                if(isVideo) remoteVideo.srcObject = event.streams[0];
            };

            await peerConnection.setRemoteDescription(JSON.parse(incomingCallData.sdp));

            const answer = await peerConnection.createAnswer();
            await peerConnection.setLocalDescription(answer);

            currentCallRef = db.ref(`calls/${currentUser.uid}/${incomingCallData.key}`);
            await currentCallRef.update({
                type: 'answer',
                sdp: JSON.stringify(peerConnection.localDescription)
            });
            
            peerConnection.onicecandidate = (event) => {
                if (event.candidate) {
                    currentCallRef.child('candidates').push(JSON.stringify(event.candidate));
                }
            };
            
            currentCallRef.child('candidates').on('child_added', (snapshot) => {
                const candidate = JSON.parse(snapshot.val());
                if(peerConnection.remoteDescription) {
                     peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
                }
            });

        } catch (e) {
            console.error(e);
            endCall();
        }
    });
}

function listenForAnswer(friendId, callId) {
    const callRef = db.ref(`calls/${friendId}/${callId}`);
    
    callRef.on('value', async (snapshot) => {
        const data = snapshot.val();
        if (data && data.type === 'answer' && !peerConnection.currentRemoteDescription) {
            // "Connected" টেক্সট দেখানোর দরকার নেই কারণ onconnectionstatechange এটা হ্যান্ডেল করবে
            const answer = JSON.parse(data.sdp);
            await peerConnection.setRemoteDescription(answer);
        }
    });

    callRef.child('candidates').on('child_added', (snapshot) => {
        const candidate = JSON.parse(snapshot.val());
        if(peerConnection && peerConnection.remoteDescription) {
            peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
        }
    });
}

// 5. কল হিস্ট্রি সেভ করা (মেসেজ হিসেবে)
function saveCallLog() {
    if (!currentUser || !currentFriendId || callSeconds === 0) return; // যদি কথা না হয় (০ সেকেন্ড), সেভ করার দরকার নেই

    const chatId = getChatId(currentUser.uid, currentFriendId);
    const durationText = formatTime(callSeconds);
    const callTypeLabel = currentCallType === 'video' ? '🎥 Video Call' : '📞 Audio Call';
    
    const message = {
        senderId: currentUser.uid,
        text: `${callTypeLabel} - ${durationText}`, // মেসেজ বডিতে কলের ডিটেইলস
        type: 'text', // বা চাইলে নতুন টাইপ 'call_log' দিতে পারো, কিন্তু বর্তমানে 'text' দিলে এরর কম হবে
        timestamp: Date.now()
    };

    // মেসেজ হিসেবে পুশ করা
    db.ref(`messages/${chatId}`).push(message);
}


// 6. কল কেটে দেওয়া (End Call)
function endCall() {
    // কল কাটার আগে লগ সেভ করো
    if (peerConnection && peerConnection.connectionState === 'connected') {
        saveCallLog();
    }

    if (peerConnection) peerConnection.close();
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
    }
    
    endCallUI();
    hideIncomingCallUI();
    
    if (currentCallRef) currentCallRef.remove();
    
    peerConnection = null;
    localStream = null;
    currentCallRef = null;
    currentFriendId = null;
}

// বাটন ইভেন্ট লিসেনার
const videoCallBtn = document.getElementById('header-video-call-btn');
const audioCallBtn = document.getElementById('header-audio-call-btn');
const modalVideoBtn = document.getElementById('modal-video-call-btn');
const modalAudioBtn = document.getElementById('modal-audio-call-btn');
const endCallBtn = document.getElementById('end-call-btn');
const rejectCallBtn = document.getElementById('reject-call-btn');

if(videoCallBtn) videoCallBtn.addEventListener('click', () => startCall(true));
if(audioCallBtn) audioCallBtn.addEventListener('click', () => startCall(false));

if(modalVideoBtn) {
    modalVideoBtn.addEventListener('click', () => {
        document.getElementById('partner-profile-modal').classList.add('hidden');
        startCall(true);
    });
}

if(modalAudioBtn) {
    modalAudioBtn.addEventListener('click', () => {
        document.getElementById('partner-profile-modal').classList.add('hidden');
        startCall(false);
    });
}

if(endCallBtn) endCallBtn.addEventListener('click', endCall);

if(rejectCallBtn) {
    rejectCallBtn.addEventListener('click', () => {
        hideIncomingCallUI();
        if(incomingCallData) {
            // কল রিজেক্ট করলে ডাটা মুছে ফেলা
            db.ref(`calls/${currentUser.uid}/${incomingCallData.key}`).remove();
        }
    });
}

// অথেনটিকেশন চেক
const checkAuthInterval = setInterval(() => {
    if (typeof firebase !== 'undefined' && firebase.auth()) {
        clearInterval(checkAuthInterval);
        firebase.auth().onAuthStateChanged((user) => {
            if (user) {
                listenForIncomingCalls();
            }
        });
    }
}, 500);