FROM node:20-alpine
WORKDIR /app
COPY . .
EXPOSE 3000 3001 3002 3003 3004 3005 3006 3007 3008 3009 3010
CMD ["sh", "-c", "node scripts/seed.js && node scripts/start-all.js"]
