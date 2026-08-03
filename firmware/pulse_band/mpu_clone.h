#pragma once
//
// Drop-in replacement for Adafruit_MPU6050 that tolerates clone silicon.
//
// Why this exists: Adafruit_MPU6050::begin() reads WHO_AM_I (0x75) and requires
// exactly 0x68, then calls a private _init(). The GY-521 modules in this build
// report 0x72 -- they ACK the address and every data register behaves like a
// real MPU6050, but begin() rejects them and the band streams zeros forever
// (which shows up as energy pinned at exactly 0.667).
//
// There is no public way to skip that check, so this drives the registers
// directly. The register map below is the documented MPU6050 one, which the
// 0x70/0x71/0x72 clones implement compatibly for accel and gyro.
//
// Units match Adafruit exactly -- accel in m/s^2, gyro in rad/s -- so callers
// and the RAD_TO_DPS conversions in pulse_band.ino need no changes.

#include <Adafruit_Sensor.h>   // sensors_event_t only
#include <Wire.h>

// Same names and values as the Adafruit enums, so call sites are unchanged.
typedef enum { MPU6050_RANGE_2_G = 0, MPU6050_RANGE_4_G, MPU6050_RANGE_8_G, MPU6050_RANGE_16_G } mpu6050_accel_range_t;
typedef enum { MPU6050_RANGE_250_DEG = 0, MPU6050_RANGE_500_DEG, MPU6050_RANGE_1000_DEG, MPU6050_RANGE_2000_DEG } mpu6050_gyro_range_t;
typedef enum { MPU6050_BAND_260_HZ = 0, MPU6050_BAND_184_HZ, MPU6050_BAND_94_HZ,
               MPU6050_BAND_44_HZ, MPU6050_BAND_21_HZ, MPU6050_BAND_10_HZ, MPU6050_BAND_5_HZ } mpu6050_bandwidth_t;

class MpuClone {
public:
  // Returns true if the device ACKs and its WHO_AM_I is readable. Unlike the
  // Adafruit driver it does not care what that id actually is.
  bool begin(uint8_t address, TwoWire *wire) {
    _addr = address;
    _wire = wire;

    _wire->beginTransmission(_addr);
    if (_wire->endTransmission() != 0) return false;      // nothing at this address

    if (!readRegs(REG_WHO_AM_I, &_whoAmI, 1)) return false;  // registers unreadable

    writeReg(REG_PWR_MGMT_1, 0x80);   // device reset
    delay(100);
    writeReg(REG_PWR_MGMT_1, 0x01);   // wake, clock from gyro X PLL (steadier than internal osc)
    delay(10);
    return true;
  }

  uint8_t whoAmI() const { return _whoAmI; }

  void setAccelerometerRange(mpu6050_accel_range_t r) {
    writeReg(REG_ACCEL_CONFIG, (uint8_t)(r << 3));        // AFS_SEL is bits [4:3]
    static const float lsbPerG[] = {16384.0f, 8192.0f, 4096.0f, 2048.0f};
    _accelScale = lsbPerG[r];
  }

  void setGyroRange(mpu6050_gyro_range_t r) {
    writeReg(REG_GYRO_CONFIG, (uint8_t)(r << 3));         // FS_SEL is bits [4:3]
    static const float lsbPerDps[] = {131.0f, 65.5f, 32.8f, 16.4f};
    _gyroScale = lsbPerDps[r];
  }

  void setFilterBandwidth(mpu6050_bandwidth_t b) {
    writeReg(REG_CONFIG, (uint8_t)b);                     // DLPF_CFG is bits [2:0]
  }

  // Burst-reads accel, temperature and gyro in one transaction, as the real
  // driver does, so all three come from the same sample instant.
  bool getEvent(sensors_event_t *accel, sensors_event_t *gyro, sensors_event_t *temp) {
    uint8_t b[14];
    if (!readRegs(REG_ACCEL_XOUT_H, b, sizeof(b))) return false;

    int16_t ax = (int16_t)((b[0] << 8) | b[1]);
    int16_t ay = (int16_t)((b[2] << 8) | b[3]);
    int16_t az = (int16_t)((b[4] << 8) | b[5]);
    int16_t tr = (int16_t)((b[6] << 8) | b[7]);
    int16_t gx = (int16_t)((b[8] << 8) | b[9]);
    int16_t gy = (int16_t)((b[10] << 8) | b[11]);
    int16_t gz = (int16_t)((b[12] << 8) | b[13]);

    const uint32_t now = millis();
    if (accel) {
      accel->timestamp = now;
      accel->acceleration.x = (ax / _accelScale) * SENSORS_GRAVITY_EARTH;
      accel->acceleration.y = (ay / _accelScale) * SENSORS_GRAVITY_EARTH;
      accel->acceleration.z = (az / _accelScale) * SENSORS_GRAVITY_EARTH;
    }
    if (gyro) {
      gyro->timestamp = now;
      gyro->gyro.x = (gx / _gyroScale) * DEG_TO_RAD_F;    // rad/s, matching Adafruit
      gyro->gyro.y = (gy / _gyroScale) * DEG_TO_RAD_F;
      gyro->gyro.z = (gz / _gyroScale) * DEG_TO_RAD_F;
    }
    if (temp) {
      temp->timestamp = now;
      temp->temperature = (tr / 340.0f) + 36.53f;         // per the MPU6050 datasheet
    }
    return true;
  }

private:
  static const uint8_t REG_CONFIG = 0x1A;
  static const uint8_t REG_GYRO_CONFIG = 0x1B;
  static const uint8_t REG_ACCEL_CONFIG = 0x1C;
  static const uint8_t REG_ACCEL_XOUT_H = 0x3B;
  static const uint8_t REG_PWR_MGMT_1 = 0x6B;
  static const uint8_t REG_WHO_AM_I = 0x75;
  static constexpr float DEG_TO_RAD_F = 0.017453293f;

  void writeReg(uint8_t reg, uint8_t val) {
    _wire->beginTransmission(_addr);
    _wire->write(reg);
    _wire->write(val);
    _wire->endTransmission();
  }

  bool readRegs(uint8_t reg, uint8_t *out, uint8_t n) {
    _wire->beginTransmission(_addr);
    _wire->write(reg);
    if (_wire->endTransmission(false) != 0) return false;  // repeated start
    if (_wire->requestFrom(_addr, n) != n) return false;
    for (uint8_t i = 0; i < n; i++) out[i] = _wire->read();
    return true;
  }

  TwoWire *_wire = nullptr;
  uint8_t _addr = 0x68;
  uint8_t _whoAmI = 0;
  float _accelScale = 4096.0f;   // defaults match the ranges set in setup()
  float _gyroScale = 32.8f;
};
