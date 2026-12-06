'use strict';

const path = require('path');
const fs = require('fs');
const Module = require('module');
const { parentPort } = require('worker_threads');

// Map '@tensorflow/tfjs-node' -> pure JS '@tensorflow/tfjs' inside this isolated Worker Thread
// so CPU-intensive face inference NEVER blocks the Next.js Main Thread event loop.
const origLoad = Module._load;
Module._load = function (req, ...args) {
    if (req === '@tensorflow/tfjs-node') {
        return require('@tensorflow/tfjs');
    }
    return origLoad.call(this, req, ...args);
};

const faceapi = require('@vladmandic/face-api');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');

let modelsLoaded = false;
let modelLoadingPromise = null;

async function ensureModelsReady() {
    if (modelsLoaded) return;
    if (modelLoadingPromise) return modelLoadingPromise;

    modelLoadingPromise = (async () => {
        try {
            const modelPath = path.join(process.cwd(), 'public', 'models', 'face-recognition');
            await faceapi.nets.ssdMobilenetv1.loadFromDisk(modelPath);
            await faceapi.nets.faceLandmark68Net.loadFromDisk(modelPath);
            await faceapi.nets.faceRecognitionNet.loadFromDisk(modelPath);
            modelsLoaded = true;
        } catch (err) {
            modelLoadingPromise = null;
            throw err;
        }
    })();

    return modelLoadingPromise;
}

function bufferToTensor(buffer) {
    if (!buffer || buffer.length < 10) return null;
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
    let decoded;
    try {
        decoded = isPng ? PNG.sync.read(buffer) : jpeg.decode(buffer, { useTArray: true });
    } catch {
        return null;
    }

    const { width, height, data } = decoded;
    const numPixels = width * height;
    const values = new Int32Array(numPixels * 3);
    for (let i = 0; i < numPixels; i++) {
        values[i * 3 + 0] = data[i * 4 + 0];
        values[i * 3 + 1] = data[i * 4 + 1];
        values[i * 3 + 2] = data[i * 4 + 2];
    }
    return faceapi.tf.tensor3d(values, [height, width, 3], 'int32');
}

function euclideanDistance(v1, v2) {
    if (!v1 || !v2 || v1.length !== v2.length) return 999;
    let sum = 0;
    for (let i = 0; i < v1.length; i++) {
        const diff = v1[i] - v2[i];
        sum += diff * diff;
    }
    return Math.sqrt(sum);
}

async function fetchMediaBuffer(fileIdOrPath) {
    if (!fileIdOrPath || typeof fileIdOrPath !== 'string') return null;

    if (fileIdOrPath.startsWith('/')) {
        const fullPath = path.join(process.cwd(), 'public', fileIdOrPath);
        if (fs.existsSync(fullPath)) {
            return fs.readFileSync(fullPath);
        }
    }

    // Use w512 thumbnail: ~60% fewer pixels than w800 -> ~2-2.5x faster inference while preserving face accuracy
    const urls = [
        `https://drive.google.com/thumbnail?id=${fileIdOrPath}&sz=w512`,
        `https://lh3.googleusercontent.com/d/${fileIdOrPath}=w512`
    ];

    for (const url of urls) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 7000);
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timeout);
            if (res.ok) {
                const arrayBuffer = await res.arrayBuffer();
                if (arrayBuffer.byteLength > 1000) {
                    return Buffer.from(arrayBuffer);
                }
            }
        } catch {}
    }

    return null;
}

async function scanFile({ fileId, enrolledStudents = [], threshold = 0.40 }) {
    await ensureModelsReady();

    const buffer = await fetchMediaBuffer(fileId);
    if (!buffer) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: 'Không thể tải tệp hình ảnh/video từ Drive',
            aiScanned: true
        };
    }

    const tensor = bufferToTensor(buffer);
    if (!tensor) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: 'Định dạng hình ảnh không hợp lệ',
            aiScanned: true
        };
    }

    let detections = [];
    try {
        detections = await faceapi
            .detectAllFaces(tensor, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.45 }))
            .withFaceLandmarks()
            .withFaceDescriptors();
    } catch (err) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: `Lỗi quét khuôn mặt: ${err.message}`,
            aiScanned: true
        };
    } finally {
        tensor.dispose();
    }

    if (!detections || detections.length === 0) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: 'Ảnh/video không rõ khuôn mặt (chụp linh kiện robot, sa bàn hoặc quay lưng)',
            aiScanned: true
        };
    }

    const matchedStudentIds = new Set();
    const studentsWithEmbeddings = enrolledStudents.filter(
        (s) => Array.isArray(s.faceDescriptor) && s.faceDescriptor.length === 128
    );

    for (const detection of detections) {
        // Proportional min face size for w512 (24px corresponds to ~37px at w800)
        if (detection.detection.box.width < 24 || detection.detection.box.height < 24) {
            continue;
        }

        let bestMatch = null;
        let minDistance = 999;
        let secondMinDistance = 999;

        for (const stu of studentsWithEmbeddings) {
            const dist = euclideanDistance(detection.descriptor, stu.faceDescriptor);
            if (dist < minDistance) {
                secondMinDistance = minDistance;
                minDistance = dist;
                bestMatch = stu;
            } else if (dist < secondMinDistance) {
                secondMinDistance = dist;
            }
        }

        const margin = secondMinDistance - minDistance;
        // Tier 1: Chính diện / rõ nét (d <= 0.40) với cổng lọc độ mơ hồ (margin >= 0.035 khi d > 0.34)
        const passStrict = minDistance <= threshold && !(minDistance > 0.34 && margin < 0.035);
        // Tier 2: Góc nghiêng / cúi đầu thao tác robot (0.40 < d <= 0.46) chỉ nhận khi tách biệt rõ với ứng viên thứ 2 (margin >= 0.045)
        const passAngled = minDistance > threshold && minDistance <= 0.46 && margin >= 0.045;

        if (bestMatch && (passStrict || passAngled)) {
            matchedStudentIds.add(bestMatch.ID);
        }
    }

    if (matchedStudentIds.size === 0) {
        return {
            isRejected: true,
            taggedStudentIds: [],
            reason: 'Khuôn mặt trong ảnh/video không khớp với bất kỳ học viên nào trong lớp',
            aiScanned: true
        };
    }

    return {
        isRejected: false,
        taggedStudentIds: Array.from(matchedStudentIds),
        confidence: 0.95,
        aiScanned: true
    };
}

// Serialize jobs inside the worker so memory stays bounded
let queue = Promise.resolve();

parentPort.on('message', (msg) => {
    const { jobId, fileId, enrolledStudents, threshold } = msg || {};
    queue = queue.then(async () => {
        try {
            const result = await scanFile({ fileId, enrolledStudents, threshold });
            parentPort.postMessage({ jobId, ok: true, result });
        } catch (err) {
            parentPort.postMessage({
                jobId,
                ok: false,
                error: err?.message || 'Worker scan error'
            });
        }
    });
});
