FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# Generate Prisma client types before compiling TypeScript.
# DATABASE_URL is not used to connect during generate — it only
# tells Prisma which provider dialect to generate types for.
RUN DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy" npx prisma generate
RUN npm run build
CMD ["node", "dist/index.js"]
