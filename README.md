# TETR.IO Replay Renderer

App render file replay TETR.IO (`.ttr` và `.ttrm`) sang video `.mp4` sử dụng **chính engine WebGL/PixiJS và WebAudio của TETR.IO** để đạt chất lượng giống TETR.IO nhất, đồng thời **loại bỏ hoàn toàn UI replay tool của TETR.IO** (`#replaytools`, chat, thông báo...).

## Yêu cầu hệ thống
- `electron43` (đã cài sẵn trên máy tại `/usr/bin/electron43`)
- `ffmpeg` (đã cài sẵn trên máy tại `/usr/bin/ffmpeg`)
- Kết nối Internet ở lần đầu tiên để tải & cache bộ client của TETR.IO (các lần sau chạy hoàn toàn offline).

## Cách sử dụng

### 1. Giao diện Desktop (GUI)
```bash
./start.sh
```
1. Nhấn **Setup / Update Engine** ở lần đầu sử dụng để tải và cache engine TETR.IO.
2. Kéo thả hoặc chọn file `.ttr` / `.ttrm`.
3. Chọn độ phân giải (1080p/720p/1440p), FPS (60/30), mức đồ họa, hoặc file `.ttc` / `.tpse` nếu muốn dùng skin/cấu hình riêng.
4. Nhấn **Render MP4**.

### 2. Dòng lệnh (CLI)
```bash
# Cài đặt cache client lần đầu
./render.sh --setup

# Render toàn bộ replay sang MP4 (1080p60, mặc định)
./render.sh match.ttrm output.mp4

# Render chỉ các round 1, 3, 5 và xuất thêm từng clip round riêng
./render.sh match.ttrm highlights.mp4 --rounds 1,3,5 --split-rounds

# Xem tất cả tùy chọn
./render.sh --help
```

