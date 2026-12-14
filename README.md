# 炉边 · By the Hearth

外面很冷，进来坐。一间可以添柴的 3D 壁炉小屋。

- 全部场景用 three.js 程序化生成（木纹、石头、地毯、格子毯都是 canvas 现画的），没有图片资源
- 炉火、火星、窗外飘雪、热可可的蒸汽都是自写 shader
- 柴火噼啪声和窗外风声用 Web Audio 实时合成
- 轻点添柴、拖动环顾；手机支持陀螺仪视差，低端设备自动降分辨率

## 本地开发

```bash
npm install
npm run build   # 打包到 dist/main.js
python3 -m http.server 5173
```
