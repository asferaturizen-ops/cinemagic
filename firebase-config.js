// ============================================
//  ВСТАВЬ СВОЙ FIREBASE CONFIG СЮДА
// ============================================
// 1. Создай проект на https://console.firebase.google.com
// 2. Добавь Web App
// 3. Включи Realtime Database (в тестовом режиме на время разработки)
// 4. Скопируй firebaseConfig и замени объект ниже

const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  databaseURL: "https://YOUR_PROJECT-default-rtdb.firebaseio.com",
  projectId: "YOUR_PROJECT",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

// Экспортируем для app.js
window.FIREBASE_CONFIG = firebaseConfig;
