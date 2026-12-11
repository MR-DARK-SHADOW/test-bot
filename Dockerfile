FROM node:20-slim
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
# session folder එක volume එකක් විදිහට mount කරන්න (QR එක ආයෙ scan කරන්න ඕන නැති වෙන්න)
VOLUME ["/app/session"]
CMD ["node", "index.js"]
