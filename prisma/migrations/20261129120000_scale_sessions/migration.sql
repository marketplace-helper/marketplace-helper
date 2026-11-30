-- CreateTable
CREATE TABLE "ScaleDevice" (
    "id" UUID NOT NULL,
    "deviceId" TEXT NOT NULL,
    "pairingCodeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "userId" INTEGER,
    "pairedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ScaleDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScaleSession" (
    "id" UUID NOT NULL,
    "scaleDeviceId" UUID NOT NULL,
    "userId" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "capturadoEm" TIMESTAMP(3),
    "pesoKg" DOUBLE PRECISION,

    CONSTRAINT "ScaleSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ScaleDevice_pairingCodeHash_key" ON "ScaleDevice"("pairingCodeHash");

-- CreateIndex
CREATE INDEX "ScaleDevice_userId_deviceId_pairedAt_idx" ON "ScaleDevice"("userId", "deviceId", "pairedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ScaleSession_tokenHash_key" ON "ScaleSession"("tokenHash");

-- CreateIndex
CREATE INDEX "ScaleSession_scaleDeviceId_expiresAt_idx" ON "ScaleSession"("scaleDeviceId", "expiresAt");

-- CreateIndex
CREATE INDEX "ScaleSession_userId_idx" ON "ScaleSession"("userId");

-- AddForeignKey
ALTER TABLE "ScaleDevice" ADD CONSTRAINT "ScaleDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScaleSession" ADD CONSTRAINT "ScaleSession_scaleDeviceId_fkey" FOREIGN KEY ("scaleDeviceId") REFERENCES "ScaleDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScaleSession" ADD CONSTRAINT "ScaleSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

