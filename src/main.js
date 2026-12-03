import { GestureStabilizer, GESTURE } from './gesture.js';
import { findNearestPhotoIndex, shouldAttemptPhotoSelection } from './photo-selection.js';
import { getPhotoScatterPosition } from './photo-layout.js';
import * as THREE from 'three';
        import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
        import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
        import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
        import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
        import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

        // --- 全局配置 ---
        const CONFIG = {
            goldCount: 500,     
            silverCount: 500,   
            gemCount: 300,      
            emeraldCount: 300,  
            dustCount: 1000,    
            treeHeight: 75,
            maxRadius: 30,
            camDistance: 110,
            bloomStrength: 0.7,
            bloomThreshold: 0.35,
            bloomRadius: 0.6
        };

        const STATE = { TREE: 'tree', SCATTER: 'scatter', ZOOM: 'zoom' };
        let currentState = STATE.TREE;
        
        // --- Three.js 变量 ---
        let scene, camera, renderer, composer;
        let mainGroup = new THREE.Group();
        let goldMesh, silverMesh, gemMesh, emeraldMesh, dustSystem;
        let photoMeshes = [];
        let zoomTargetIndex = -1;
        let hoverPhotoIndex = -1;
        
        // --- 逻辑变量 ---
        let logicData = { gold: [], silver: [], gem: [], emerald: [], dust: [], star: null };
        const dummy = new THREE.Object3D();
        const cameraFrontPoint = new THREE.Vector3();
        const photoTargetWorld = new THREE.Vector3();
        let time = 0;
        
        // --- 交互变量 ---
        let handPos = { x: 0, y: 0 };
        let lastHandPos = { x: 0, y: 0 };
        let isHandPresent = false;
        let rotationVelocity = { x: 0, y: 0 };
        const gestureStabilizer = new GestureStabilizer();
        let stableGesture = GESTURE.UNKNOWN;
        let rawGesture = GESTURE.UNKNOWN;
        let lastPinchRatio = null;
        let activeStream = null;
        let detectionStopped = false;
        let detectionErrors = 0;
        let lastInferenceMs = 0;
        let predictionCount = 0;
        let activeDelegate = 'GPU';
        let activeWasmVariant = 'unknown';
        let readyAt = null;

        // --- UI 控制 ---
        window.toggleUI = function() {
            document.getElementById('canvas-wrapper').classList.toggle('hide-ui');
        };

        function updateStatus(msg, color = '#fff') {
            const status = document.getElementById('status-msg');
            if (status.textContent !== msg) status.textContent = msg;
            document.getElementById('status-dot').style.background = color;
        }

        function setLoading(title, detail = '', visible = true) {
            const loading = document.getElementById('loading');
            loading.style.display = visible ? 'flex' : 'none';
            document.getElementById('loading-title').textContent = title;
            document.getElementById('loading-detail').textContent = detail;
        }

        // 错误只以底部提示条呈现，不占用全屏遮罩，画布与上传入口保持可用。
        function showNotice(message, { retry = false } = {}) {
            const text = String(message || '').trim();
            document.getElementById('notice-text').textContent =
                text.length > 140 ? `${text.slice(0, 140)}…` : text;
            document.getElementById('notice-retry').hidden = !retry;
            document.getElementById('notice').classList.add('visible');
        }

        function dismissNotice() {
            document.getElementById('notice').classList.remove('visible');
        }

        // --- 初始化场景 ---
        function initThree() {
            const wrapper = document.getElementById('canvas-wrapper');
            const container = document.getElementById('canvas-container');
            
            scene = new THREE.Scene();
            scene.background = new THREE.Color(0x050505); 
            scene.fog = new THREE.FogExp2(0x050505, 0.002);

            updateDimensions(); // 计算初始尺寸

            camera = new THREE.PerspectiveCamera(50, wrapper.clientWidth / wrapper.clientHeight, 0.1, 1000);
            camera.position.set(0, 0, CONFIG.camDistance);

            renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false });
            renderer.setSize(wrapper.clientWidth, wrapper.clientHeight);
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // 限制DPR以优化性能
            renderer.toneMapping = THREE.ACESFilmicToneMapping;
            renderer.toneMappingExposure = 1.1;
            container.appendChild(renderer.domElement);

            const pmremGenerator = new THREE.PMREMGenerator(renderer);
            scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;

            // 灯光系统
            const ambientLight = new THREE.AmbientLight(0xffffff, 0.2);
            scene.add(ambientLight);

            const spotLight = new THREE.SpotLight(0xffddaa, 100);
            spotLight.position.set(30, 80, 50);
            spotLight.angle = Math.PI / 4;
            spotLight.penumbra = 1;
            scene.add(spotLight);

            const blueLight = new THREE.PointLight(0x4488ff, 50, 200);
            blueLight.position.set(-40, -20, 40);
            scene.add(blueLight);
            
            // 后处理
            const renderScene = new RenderPass(scene, camera);
            const bloomPass = new UnrealBloomPass(new THREE.Vector2(wrapper.clientWidth, wrapper.clientHeight), 1.5, 0.4, 0.85);
            bloomPass.threshold = CONFIG.bloomThreshold;
            bloomPass.strength = CONFIG.bloomStrength;
            bloomPass.radius = CONFIG.bloomRadius;

            composer = new EffectComposer(renderer);
            composer.addPass(renderScene);
            composer.addPass(bloomPass);

            createMaterialsAndMeshes();
            createDust();
            createStarField();

            scene.add(mainGroup);
            window.addEventListener('resize', onWindowResize);
        }

        function updateDimensions() {
            const width = Math.max(1, document.documentElement.clientWidth || window.innerWidth);
            const height = Math.max(1, document.documentElement.clientHeight || window.innerHeight);
            const wrapper = document.getElementById('canvas-wrapper');
            wrapper.style.width = width + 'px';
            wrapper.style.height = height + 'px';
            return { width, height };
        }

        function createMaterialsAndMeshes() {
            // 使用 MeshPhysicalMaterial 获得更好的金属质感
            const goldMat = new THREE.MeshPhysicalMaterial({
                color: 0xffaa00, metalness: 1.0, roughness: 0.15, clearcoat: 1.0, emissive: 0xaa5500, emissiveIntensity: 0.1
            });
            const silverMat = new THREE.MeshPhysicalMaterial({
                color: 0xffffff, metalness: 0.9, roughness: 0.2, clearcoat: 1.0
            });
            const gemMat = new THREE.MeshPhysicalMaterial({
                color: 0xff0044, metalness: 0.1, roughness: 0.0, transmission: 0.6, thickness: 1.5, emissive: 0x550011, emissiveIntensity: 0.4
            });
            const emeraldMat = new THREE.MeshPhysicalMaterial({
                color: 0x00aa55, metalness: 0.2, roughness: 0.1, transmission: 0.5, thickness: 1.5, emissive: 0x002211, emissiveIntensity: 0.3
            });

            goldMesh = createInstancedMesh(new THREE.SphereGeometry(0.7, 12, 12), goldMat, CONFIG.goldCount, logicData.gold);
            silverMesh = createInstancedMesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), silverMat, CONFIG.silverCount, logicData.silver);
            gemMesh = createInstancedMesh(new THREE.OctahedronGeometry(0.8, 0), gemMat, CONFIG.gemCount, logicData.gem);
            emeraldMesh = createInstancedMesh(new THREE.ConeGeometry(0.5, 1.2, 6), emeraldMat, CONFIG.emeraldCount, logicData.emerald);

            // 树顶之星
            const starGeo = new THREE.OctahedronGeometry(3.0, 0);
            const starMat = new THREE.MeshPhysicalMaterial({ 
                color: 0xffffff, metalness:0.8, roughness:0, emissive:0xffffee, emissiveIntensity:1.5 
            });
            const star = new THREE.Mesh(starGeo, starMat);
            star.userData = { 
                treePos: new THREE.Vector3(0, CONFIG.treeHeight/2 + 2.5, 0), 
                scatterPos: new THREE.Vector3(0, 60, 0) 
            };
            star.position.copy(star.userData.treePos);
            mainGroup.add(star);
            logicData.star = star;
        }

        function createInstancedMesh(geo, mat, count, dataArray) {
            const mesh = new THREE.InstancedMesh(geo, mat, count);
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            mainGroup.add(mesh);
            
            // 预生成每个粒子的逻辑数据
            for (let i = 0; i < count; i++) {
                const h = Math.random() * CONFIG.treeHeight - CONFIG.treeHeight/2;
                const normH = (h + CONFIG.treeHeight/2) / CONFIG.treeHeight;
                // 树形：下宽上窄
                const rMax = CONFIG.maxRadius * (1 - normH) * 1.1; 
                
                const r = Math.sqrt(Math.random()) * rMax; 
                const theta = Math.random() * Math.PI * 2;
                
                const treePos = new THREE.Vector3(r * Math.cos(theta), h, r * Math.sin(theta));
                // 散开：球形分布
                const scatterPos = randomSpherePoint(40 + Math.random()*50);

                dataArray.push({
                    treePos: treePos,
                    scatterPos: scatterPos,
                    currentPos: treePos.clone(),
                    scale: 0.5 + Math.random() * 0.9,
                    // 存储独立的旋转速度
                    rotSpeed: new THREE.Euler(Math.random()*0.02, Math.random()*0.02, 0),
                    rotation: new THREE.Euler(Math.random()*Math.PI, Math.random()*Math.PI, 0)
                });
            }
            return mesh;
        }

        function randomSpherePoint(r) {
            const u = Math.random(), v = Math.random();
            const theta = 2 * Math.PI * u;
            const phi = Math.acos(2 * v - 1);
            return new THREE.Vector3(
                r * Math.sin(phi) * Math.cos(theta), 
                r * Math.sin(phi) * Math.sin(theta), 
                r * Math.cos(phi)
            );
        }

        function createDust() {
            const geo = new THREE.BufferGeometry();
            const pos = new Float32Array(CONFIG.dustCount * 3);
            
            for(let i=0; i<CONFIG.dustCount; i++) {
                const h = Math.random() * CONFIG.treeHeight - CONFIG.treeHeight/2;
                const r = Math.random() * CONFIG.maxRadius + 5;
                const theta = Math.random() * Math.PI * 2;
                
                const x = r*Math.cos(theta);
                const z = r*Math.sin(theta);
                
                pos[i*3] = x; pos[i*3+1] = h; pos[i*3+2] = z;
                
                logicData.dust.push({
                    treePos: new THREE.Vector3(x, h, z),
                    scatterPos: randomSpherePoint(70),
                    currentPos: new THREE.Vector3(x, h, z),
                    velocity: Math.random() * 0.05 + 0.02
                });
            }
            geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            
            const mat = new THREE.PointsMaterial({ 
                color: 0xffd700, size: 0.5, transparent: true, opacity: 0.4, 
                blending: THREE.AdditiveBlending, depthWrite: false 
            });
            dustSystem = new THREE.Points(geo, mat);
            mainGroup.add(dustSystem);
        }

        function createStarField() {
            const geo = new THREE.BufferGeometry();
            const pos = [];
            for(let i=0; i<800; i++) {
                pos.push((Math.random()-0.5)*800, (Math.random()-0.5)*800, (Math.random()-0.5)*800);
            }
            geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
            const stars = new THREE.Points(geo, new THREE.PointsMaterial({color: 0x666666, size: 1.0, transparent: true, opacity: 0.6}));
            scene.add(stars);
        }

        // --- 核心动画循环 ---
        function animate() {
            requestAnimationFrame(animate);
            time += 0.01;

            // 1. 更新实例化网格
            updateMeshLogic(goldMesh, logicData.gold);
            updateMeshLogic(silverMesh, logicData.silver);
            updateMeshLogic(gemMesh, logicData.gem);
            updateMeshLogic(emeraldMesh, logicData.emerald);

            // 2. 更新粒子与照片
            updateDustLogic();
            updatePhotoLogic();
            
            // 3. 更新树顶星
            if (logicData.star) {
                let target = currentState === STATE.TREE ? logicData.star.userData.treePos : logicData.star.userData.scatterPos;
                logicData.star.position.lerp(target, 0.05);
                logicData.star.rotation.y += 0.01;
            }

            // 4. 全局旋转与惯性处理
            handlePhysicsRotation();

            composer.render();
        }

        function handlePhysicsRotation() {
            if (currentState === STATE.ZOOM) {
                // 缩放模式下停止旋转，方便观看
                rotationVelocity.x *= 0.8;
                rotationVelocity.y *= 0.8;
            } else if (currentState === STATE.SCATTER) {
                if (isHandPresent && stableGesture === GESTURE.OPEN) {
                    const deltaX = handPos.x - lastHandPos.x;
                    const deltaY = handPos.y - lastHandPos.y;
                    
                    // 增加灵敏度但限制最大速度
                    if (Math.abs(deltaX) > 0.001) rotationVelocity.y += deltaX * 0.2;
                    if (Math.abs(deltaY) > 0.001) rotationVelocity.x += deltaY * 0.1;
                    
                    lastHandPos.x = handPos.x;
                    lastHandPos.y = handPos.y;
                }
                
                // 应用速度
                mainGroup.rotation.y += rotationVelocity.y;
                mainGroup.rotation.x += rotationVelocity.x;
                
                // 阻尼效果
                rotationVelocity.y = THREE.MathUtils.clamp(rotationVelocity.y * 0.95, -0.12, 0.12);
                rotationVelocity.x = THREE.MathUtils.clamp(rotationVelocity.x * 0.95, -0.12, 0.12);
                
                // 回正 X 轴
                mainGroup.rotation.x *= 0.98; 
            } else {
                // 树形态自动旋转
                mainGroup.rotation.y += 0.004;
                mainGroup.rotation.x *= 0.95;
            }
        }

        function updateMeshLogic(mesh, dataArray) {
            const isZoom = currentState === STATE.ZOOM;
            const isTree = currentState === STATE.TREE;

            for (let i = 0; i < dataArray.length; i++) {
                const item = dataArray[i];
                let target = isTree ? item.treePos : item.scatterPos;
                if(isZoom) target = item.scatterPos; // 放大时背景保持散开

                // 散开时的呼吸效果
                if (!isTree) item.currentPos.y += Math.sin(time + i * 0.1) * 0.01;

                // 位置插值
                item.currentPos.lerp(target, 0.08);
                
                // 自转
                item.rotation.x += item.rotSpeed.x;
                item.rotation.y += item.rotSpeed.y;

                let s = item.scale;
                if(isZoom) s *= 0.5; // 聚焦时背景粒子变小，突出照片

                dummy.position.copy(item.currentPos);
                dummy.rotation.copy(item.rotation);
                dummy.scale.setScalar(s);
                dummy.updateMatrix();
                mesh.setMatrixAt(i, dummy.matrix);
            }
            mesh.instanceMatrix.needsUpdate = true;
        }

        function updateDustLogic() {
            const positions = dustSystem.geometry.attributes.position.array;
            const isTree = currentState === STATE.TREE;

            for(let i=0; i<logicData.dust.length; i++) {
                const item = logicData.dust[i];
                
                if (isTree) {
                    // 树形态：粒子向上流动并限制在圆锥内
                    item.currentPos.y += item.velocity;
                    if(item.currentPos.y > CONFIG.treeHeight/2) item.currentPos.y = -CONFIG.treeHeight/2;
                    
                    // 简单的圆柱限制，避免计算过于复杂
                    const rMax = CONFIG.maxRadius * (1 - (item.currentPos.y + CONFIG.treeHeight/2)/CONFIG.treeHeight) + 5;
                    const rCurr = Math.sqrt(item.currentPos.x**2 + item.currentPos.z**2);
                    if(rCurr > rMax) {
                        item.currentPos.x *= 0.95;
                        item.currentPos.z *= 0.95;
                    }
                } else {
                    // 散开形态：飞向随机点
                    item.currentPos.lerp(item.scatterPos, 0.05);
                }

                positions[i*3] = item.currentPos.x;
                positions[i*3+1] = item.currentPos.y;
                positions[i*3+2] = item.currentPos.z;
            }
            dustSystem.geometry.attributes.position.needsUpdate = true;
        }

        function updatePhotoLogic() {
            photoMeshes.forEach((mesh, idx) => {
                let targetPos, targetScale = 2.0;
                const isHovered = currentState === STATE.SCATTER && hoverPhotoIndex === idx;
                const frame = mesh.children[0];
                if (frame?.material) {
                    frame.material.emissive.setHex(isHovered ? 0x8a5a00 : 0x000000);
                    frame.material.emissiveIntensity = isHovered ? 0.9 : 0;
                }
                
                if (currentState === STATE.ZOOM && idx === zoomTargetIndex) {
                    // Three.js cameras look down local -Z. Place the photo 55
                    // units in front of the camera, then transform into the
                    // rotating group's local space.
                    cameraFrontPoint.set(0, 0, -55).applyMatrix4(camera.matrixWorld);
                    targetPos = mainGroup.worldToLocal(photoTargetWorld.copy(cameraFrontPoint));
                    targetScale = 5.0;
                    mesh.lookAt(camera.position);
                } else {
                    targetPos = currentState === STATE.TREE
                        ? mesh.userData.treePos
                        : getPhotoScatterPosition(idx, photoMeshes.length, camera, mainGroup, time);
                    if (currentState === STATE.SCATTER) {
                        targetScale = isHovered ? 3.35 : 3.0;
                    }

                    if (currentState === STATE.TREE) {
                         mesh.rotation.copy(mesh.userData.baseRot);
                         mesh.rotation.y += 0.01;
                    } else {
                        mesh.lookAt(camera.position);
                    }
                }
                
                mesh.position.lerp(targetPos, 0.1);
                
                const currentScale = mesh.scale.x;
                const newScale = THREE.MathUtils.lerp(currentScale, targetScale, 0.1);
                mesh.scale.setScalar(newScale);
            });
        }

        // --- 交互系统 (MediaPipe，全部资源离线) ---
        function loadLocalScript(src) {
            return new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = src;
                script.addEventListener('load', resolve, { once: true });
                script.addEventListener('error', () => reject(new Error(`缺少本地资源：${src}`)), { once: true });
                document.body.appendChild(script);
            });
        }

        async function createLocalHandLandmarker() {
            const simd = await FilesetResolver.isSimdSupported();
            const variant = simd ? 'vision_wasm_internal' : 'vision_wasm_nosimd_internal';
            activeWasmVariant = variant;
            await Promise.all([
                loadLocalScript(`./vendor/mediapipe/${variant}.embedded.js`),
                loadLocalScript('./vendor/mediapipe/hand_landmarker.embedded.js')
            ]);

            const offline = window.ChristmasTreeOffline;
            const modelAssetBuffer = offline?.take('__MP_HAND_MODEL__');
            const loaderKey = simd ? '__MP_LOADER_INTERNAL__' : '__MP_LOADER_NOSIMD__';
            const wasmKey = simd ? '__MP_WASM_INTERNAL__' : '__MP_WASM_NOSIMD__';
            const loaderUrl = offline?.takeUrl(loaderKey, 'text/javascript');
            const wasmUrl = offline?.takeUrl(wasmKey, 'application/wasm');
            if (!modelAssetBuffer || !loaderUrl || !wasmUrl) {
                if (loaderUrl) URL.revokeObjectURL(loaderUrl);
                if (wasmUrl) URL.revokeObjectURL(wasmUrl);
                throw new Error('本地手部模型或 WASM 缺失，请确认 vendor/mediapipe 目录完整。');
            }

            // WasmFileset accepts Blob URLs; modelAssetBuffer avoids file:// fetch.
            const vision = { wasmLoaderPath: loaderUrl, wasmBinaryPath: wasmUrl };
            const options = delegate => ({
                baseOptions: { modelAssetBuffer: modelAssetBuffer.slice(), delegate },
                runningMode: 'VIDEO',
                numHands: 1,
                minHandDetectionConfidence: 0.5,
                minHandPresenceConfidence: 0.5,
                minTrackingConfidence: 0.5
            });

            try {
                try {
                    activeDelegate = 'GPU';
                    return await HandLandmarker.createFromOptions(vision, options('GPU'));
                } catch (gpuError) {
                    console.warn('GPU delegate unavailable; trying CPU fallback.', gpuError);
                    activeDelegate = 'CPU';
                    return await HandLandmarker.createFromOptions(vision, options('CPU'));
                }
            } finally {
                URL.revokeObjectURL(loaderUrl);
                URL.revokeObjectURL(wasmUrl);
            }
        }

        async function requestCamera() {
            if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
                const error = new Error('请使用最新版 Chrome/Edge，并通过 HTTPS、localhost 或可信的本地文件打开。');
                error.name = 'SecurityError';
                throw error;
            }
            updateStatus('请在浏览器中允许摄像头权限', '#ffd700');
            return navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: 'user',
                    width: { ideal: 640 },
                    height: { ideal: 480 },
                    frameRate: { ideal: 30 }
                },
                audio: false
            });
        }

        async function startVideo(video, stream) {
            let timeoutId;
            const firstFrame = video.readyState >= 2 ? Promise.resolve() : new Promise((resolve, reject) => {
                const onLoaded = () => { clearTimeout(timeoutId); resolve(); };
                video.addEventListener('loadeddata', onLoaded, { once: true });
                timeoutId = setTimeout(() => {
                    video.removeEventListener('loadeddata', onLoaded);
                    reject(new Error('等待摄像头首帧超时，请检查设备是否被其他应用占用。'));
                }, 15000);
            });

            video.srcObject = stream;
            await Promise.all([video.play(), firstFrame]);
            if (video.videoWidth > 0 && video.videoHeight > 0) {
                const preview = document.getElementById('video-container');
                preview.style.height = 'auto';
                preview.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
            }
        }

        function showInitializationError(error) {
            console.error(error);
            let title = '手势引擎初始化失败';
            let status = '本地模型或图形环境初始化失败';
            let detail = error?.message || String(error);

            if (error?.name === 'NotAllowedError') {
                title = '摄像头权限未开启';
                status = '请允许摄像头权限后重试';
                detail = '检查浏览器地址栏的摄像头图标，以及 Windows 隐私设置中的摄像头权限。';
            } else if (error?.name === 'NotFoundError') {
                title = '未检测到摄像头';
                status = '请连接可用摄像头';
                detail = '连接摄像头后点击重试。';
            } else if (error?.name === 'NotReadableError') {
                title = '摄像头暂时不可用';
                status = '摄像头可能被其他应用占用';
                detail = '关闭正在使用摄像头的应用后重试。';
            } else if (error?.name === 'SecurityError') {
                title = '当前环境不能调用摄像头';
                status = '请更换浏览器或打开方式';
            }

            setLoading('', '', false);
            showNotice(`${title}：${detail}`, { retry: true });
            updateStatus(status, '#f66');
        }

        async function setupMediaPipe() {
            detectionStopped = false;
            detectionErrors = 0;
            setLoading('正在启用手势识别', '离线加载模型，同时请求摄像头权限…');

            let stream = null;
            let handLandmarker = null;
            let failed = false;
            const video = document.getElementById('input-video');

            const landmarkerPromise = createLocalHandLandmarker().then(instance => {
                handLandmarker = instance;
                if (failed) instance.close();
                return instance;
            });
            const cameraPromise = requestCamera().then(mediaStream => {
                stream = mediaStream;
                if (failed) mediaStream.getTracks().forEach(track => track.stop());
                return mediaStream;
            });

            try {
                const [landmarker] = await Promise.all([landmarkerPromise, cameraPromise]);
                activeStream = stream;
                setLoading('正在启动摄像头', '等待视频首帧…');
                await startVideo(video, stream);

                setLoading('正在预热手势识别', '首次推理可能需要短暂等待…');
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                predictWebcam(landmarker, video);
                readyAt = performance.now();
                setLoading('', '', false);
                updateStatus(`系统就绪（${activeDelegate}），请伸手`, '#0f0');
            } catch (error) {
                failed = true;
                if (handLandmarker) handLandmarker.close();
                if (stream) stream.getTracks().forEach(track => track.stop());
                activeStream = null;
                showInitializationError(error);
            }
        }

        let lastVideoTime = -1;
        let lastPredictionTime = 0;
        const PREDICTION_INTERVAL = 50;

        function predictWebcam(handLandmarker, video) {
            const now = performance.now();
            try {
                if (video.currentTime !== lastVideoTime && now - lastPredictionTime >= PREDICTION_INTERVAL) {
                    lastVideoTime = video.currentTime;
                    lastPredictionTime = now;
                    const started = performance.now();
                    const result = handLandmarker.detectForVideo(video, now);
                    lastInferenceMs = performance.now() - started;
                    predictionCount++;
                    drawAndProcess(video, result);
                    detectionErrors = 0;
                }
            } catch (error) {
                console.error('Hand detection failed.', error);
                detectionErrors++;
                if (detectionErrors >= 3) {
                    detectionStopped = true;
                    setLoading('', '', false);
                    showNotice('手势检测已暂停：连续检测失败，请重试。', { retry: true });
                    updateStatus('手势检测异常，请重试', '#f66');
                }
            } finally {
                if (!detectionStopped) requestAnimationFrame(() => predictWebcam(handLandmarker, video));
            }
        }
        
        function drawAndProcess(video, result) {
            const canvas = document.getElementById('skeleton-canvas');
            const ctx = canvas.getContext('2d');
            if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
            }
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            let frame;
            if (result.landmarks?.length > 0) {
                const landmarks = result.landmarks[0];
                if (!isHandPresent) {
                    lastHandPos.x = handPos.x;
                    lastHandPos.y = handPos.y;
                }
                isHandPresent = true;
                drawSkeleton(ctx, landmarks, canvas.width, canvas.height);
                frame = gestureStabilizer.update(landmarks, canvas.width, canvas.height);
                handleGesture(landmarks, frame);
            } else {
                isHandPresent = false;
                hoverPhotoIndex = -1;
                frame = gestureStabilizer.updateWithoutHand();
                stableGesture = frame.stableGesture;
                rawGesture = frame.rawGesture;
                lastPinchRatio = null;
                lastHandPos.x = handPos.x;
                lastHandPos.y = handPos.y;
            }
        }

        function drawSkeleton(ctx, landmarks, w, h) {
            ctx.lineWidth = 3; ctx.strokeStyle = '#00ff88'; ctx.fillStyle = '#ff0044';
            const connections = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
            
            ctx.beginPath();
            for (let c of connections) {
                const s = landmarks[c[0]];
                const e = landmarks[c[1]];
                ctx.moveTo(s.x * w, s.y * h); ctx.lineTo(e.x * w, e.y * h);
            }
            ctx.stroke();
            
            // 关键点
            for(let p of landmarks) {
                ctx.beginPath(); ctx.arc(p.x * w, p.y * h, 3, 0, 2 * Math.PI); ctx.fill();
            }
        }

        function resetRotationBaseline() {
            lastHandPos.x = handPos.x;
            lastHandPos.y = handPos.y;
        }

        function handleGesture(landmarks, frame) {
            const palmX = 1 - (landmarks[0].x + landmarks[9].x) / 2;
            const palmY = (landmarks[0].y + landmarks[9].y) / 2;
            handPos.x = handPos.x * 0.7 + palmX * 0.3;
            handPos.y = handPos.y * 0.7 + palmY * 0.3;

            rawGesture = frame.rawGesture;
            stableGesture = frame.stableGesture;
            lastPinchRatio = frame.pinchRatio;
            const aimPoint = frame.pinchActive && frame.pinchPoint
                ? { x: 1 - frame.pinchPoint.x, y: frame.pinchPoint.y }
                : { x: handPos.x, y: handPos.y };
            hoverPhotoIndex = currentState !== STATE.ZOOM && photoMeshes.length
                ? selectPhotoAt(aimPoint)
                : -1;

            // A missed first attempt must not require releasing the fingers.
            // While a stable pinch is held outside ZOOM, keep testing the
            // current pinch location; a successful selection locks the target.
            if (shouldAttemptPhotoSelection(frame, currentState)) {
                if (!photoMeshes.length) {
                    if (frame.changed) updateStatus('请先上传照片，再使用捏合聚焦', '#aaa');
                    return;
                }
                switchToZoom(aimPoint);
            }

            if (!frame.changed) return;

            if (stableGesture === GESTURE.FIST) {
                currentState = STATE.TREE;
                zoomTargetIndex = -1;
                hoverPhotoIndex = -1;
                rotationVelocity.x = 0;
                rotationVelocity.y = 0;
                resetRotationBaseline();
                updateStatus('握拳：聚合圣诞树', '#0f0');
            } else if (stableGesture === GESTURE.OPEN) {
                currentState = STATE.SCATTER;
                zoomTargetIndex = -1;
                resetRotationBaseline();
                updateStatus('张手：星云散开，挥动可旋转', '#00aaff');
            }
        }

        function selectPhotoAt(pinchPoint) {
            const wrapper = document.getElementById('canvas-wrapper');
            scene.updateMatrixWorld(true);
            camera.updateMatrixWorld(true);
            return findNearestPhotoIndex(
                photoMeshes, camera, pinchPoint, wrapper.clientWidth, wrapper.clientHeight
            );
        }

        function switchToZoom(pinchPoint) {
            const selected = selectPhotoAt(pinchPoint);
            if (selected < 0) {
                updateStatus('未选中照片：请靠近照片中的画面再捏合', '#aaa');
                return;
            }
            currentState = STATE.ZOOM;
            zoomTargetIndex = selected;
            hoverPhotoIndex = -1;
            rotationVelocity.x = 0;
            rotationVelocity.y = 0;
            resetRotationBaseline();
            updateStatus(`捏合：聚焦照片 ${selected + 1}，张手退出`, '#ffd700');
        }

        function onWindowResize() {
            const dims = updateDimensions();
            camera.aspect = dims.width / dims.height;
            camera.updateProjectionMatrix();
            renderer.setSize(dims.width, dims.height);
            composer.setSize(dims.width, dims.height);
        }

        // --- 提示条 ---
        document.getElementById('notice-close').addEventListener('click', dismissNotice);
        document.getElementById('notice-retry').addEventListener('click', () => location.reload());

        // --- 照片上传处理 ---
        document.getElementById('file-input').addEventListener('change', function(e) {
            const files = e.target.files;
            if (!files.length) return;
            
            let loadedCount = 0;
            for(let i=0; i<files.length; i++) {
                const reader = new FileReader();
                reader.onload = function(evt) {
                    const img = new Image();
                    img.src = evt.target.result;
                    img.onload = () => { 
                        addPhotoMesh(img); 
                        loadedCount++;
                        updateStatus(`已加载 ${loadedCount} 张照片`, "#fff");
                    }
                }
                reader.readAsDataURL(files[i]);
            }
        });

        function addPhotoMesh(img) {
            const tex = new THREE.Texture(img);
            tex.needsUpdate = true;
            tex.colorSpace = THREE.SRGBColorSpace;
            
            // 保持比例
            let w = 4, h = 4;
            if(img.width > img.height) h = 4 * (img.height/img.width);
            else w = 4 * (img.width/img.height);

            const geo = new THREE.PlaneGeometry(w, h);
            const mat = new THREE.MeshBasicMaterial({ 
                map: tex, side: THREE.DoubleSide 
            });
            const mesh = new THREE.Mesh(geo, mat);
            
            // 金色边框
            const frame = new THREE.Mesh(
                new THREE.BoxGeometry(w+0.2, h+0.2, 0.1), 
                new THREE.MeshPhysicalMaterial({color:0xffd700, roughness:0.2, metalness:1})
            );
            frame.position.z = -0.06;
            mesh.add(frame);

            // 随机分布
            const h_pos = (Math.random() - 0.5) * CONFIG.treeHeight;
            const normH = (h_pos + CONFIG.treeHeight/2) / CONFIG.treeHeight;
            const maxR = CONFIG.maxRadius * (1 - normH) + 2;
            
            const r = maxR * (0.6 + 0.4 * Math.random());
            const theta = Math.random() * Math.PI * 2;
            
            const treePos = new THREE.Vector3(r * Math.cos(theta), h_pos, r * Math.sin(theta));

            mesh.userData = { 
                treePos, 
                baseRot: new THREE.Euler(0, theta + Math.PI/2, 0) // 面向外部
            };
            mesh.position.copy(currentState === STATE.TREE
                ? treePos
                : getPhotoScatterPosition(photoMeshes.length, photoMeshes.length + 1, camera, mainGroup, time));
            if (currentState === STATE.TREE) mesh.lookAt(new THREE.Vector3(0, h_pos, 0));
            else mesh.lookAt(camera.position);
            
            photoMeshes.push(mesh);
            mainGroup.add(mesh);
        }

        window.ChristmasTree = Object.freeze({
            version: '2.1.1-offline',
            getDiagnostics() {
                const video = document.getElementById('input-video');
                return {
                    state: currentState,
                    rawGesture,
                    stableGesture,
                    pinchRatio: lastPinchRatio,
                    photoCount: photoMeshes.length,
                    zoomTargetIndex,
                    hoverPhotoIndex,
                    delegate: activeDelegate,
                    wasmVariant: activeWasmVariant,
                    inferenceMs: lastInferenceMs,
                    predictionCount,
                    readyMs: readyAt,
                    videoWidth: video.videoWidth,
                    videoHeight: video.videoHeight,
                    cameraActive: !!activeStream && activeStream.getVideoTracks().some(track => track.readyState === 'live')
                };
            }
        });

        window.addEventListener('pagehide', () => {
            if (activeStream) activeStream.getTracks().forEach(track => track.stop());
        });

        function bootstrap() {
            try {
                setLoading('正在准备 3D 场景', '所有运行资源均来自本地目录…');
                initThree();
                animate();
                // Allow the first 3D frame to paint before WASM/GPU setup.
                requestAnimationFrame(() => requestAnimationFrame(setupMediaPipe));
            } catch (error) {
                showInitializationError(error);
            }
        }

        bootstrap();

    