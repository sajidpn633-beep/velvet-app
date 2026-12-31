# S&M Chat — Real Cross-Phone Live Setup (Free Firebase)

Is guide se aap **2 alag phones** par WhatsApp ki tarah live messages, photos, aur voice notes bhej sakte hain (100% free plan).

1. **Firebase Console kholein:** https://console.firebase.google.com par jayein aur Google account se login karein.
2. **Naya Project banayein:** **Add project** par tap karein (naam e.g. `sm-chat-app`), Google Analytics off kar ke **Create project** daba dein.
3. **Web App register karein:** Project settings mein **`</>` (Web)** icon par click karein, naam `SM App` likhein, aur **Register app** ke baad jo `firebaseConfig = { ... }` object dikhe usay copy kar lein.
4. **Firestore Database ON karein:** Left menu mein **Build → Firestore Database → Create database → Start in test mode** choose karein (taake foran live chat chal jaye). *Note: Baad mein security ke liye Firestore Rules ko apni room/auth ke liye tighten kar sakte hain.*
5. **App mein paste karein:** **S&M App → 💬 S&M Chat → ⚙️ Cloud Setup** button kholein, apna `firebaseConfig` JSON paste kar ke **Connect Live Cloud** daba dein. Dono phones par **same Room Code** (jaise `sm-love-room`) rakhein aur apna apna naam likh lein!

## Phone mein App ki tarah Install kaise karein?
1. `SM-App-Deploy.zip` ko Netlify par upload kar dein.
2. Chrome mein apni live URL kholein.
3. Upar **`📲 Install App`** button ya Chrome menu **`⋮ → Add to Home screen / Install app`** par tap karein.
4. Ab **`S❤️M`** icon aap ke phone mein bilkul asli app ki tarah khulega!
