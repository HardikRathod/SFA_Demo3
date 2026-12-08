FROM node:24-slim AS frontend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html ./
COPY src ./src
COPY public ./public
RUN npm run build

FROM python:3.13-slim
WORKDIR /app
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend ./backend
COPY src/admin-masters.json ./src/admin-masters.json
COPY --from=frontend /app/dist ./dist
CMD ["uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "8000"]
