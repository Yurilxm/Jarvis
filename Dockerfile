# Jarvis - Node.js CLI tool
FROM node:20-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install deps (including dev for testing)
RUN npm ci --prefer-offline --no-audit --no-fund

# Copy source
COPY . .

# Link CLI globally
RUN npm link

ENTRYPOINT ["jarvis"]
CMD ["--help"]